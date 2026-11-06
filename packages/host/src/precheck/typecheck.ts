// Pre-check 1: type check the workspace plugins against the real React Native types
// (react-native/types_generated) and the Studio's plugin API (plugin-env.d.ts).
// Uses TypeScript 7 (the native tsc). Settings aim at real bugs, not style: strict null checks on,
// implicit any allowed (agents write `ctx: any` a lot).
import { execFile } from 'node:child_process';
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NATIVE_MODULES } from '@shapeshift/protocol';
import type { PrecheckProblem } from './types.ts';

const require = createRequire(import.meta.url);
const TSC = join(dirname(require.resolve('typescript/package.json')), 'bin/tsc');
const ENV = fileURLToPath(new URL('./plugin-env.d.ts', import.meta.url));
// Types resolve from the host's own node_modules, not the workspace (the workspace has none).
const TYPES_ROOT = dirname(dirname(require.resolve('react-native/package.json')));

// Native modules in the Studio binary (NATIVE_MODULES), mapped to the declarations their
// package.json points at.
const NATIVE_PATHS = Object.fromEntries(
  Object.keys(NATIVE_MODULES).map((name) => {
    const dir = join(TYPES_ROOT, name);
    const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as { types?: string; typings?: string };
    return [name, [join(dir, pkg.types ?? pkg.typings ?? 'index.d.ts')]];
  }),
);

export async function typecheck(workspaceDir: string) {
  const workspace = resolve(workspaceDir);
  const dir = join(workspace, '.shapeshift/types');
  mkdirSync(dir, { recursive: true });
  copyFileSync(ENV, join(dir, 'shapeshift-env.d.ts'));
  writeFileSync(
    join(dir, 'tsconfig.json'),
    JSON.stringify(
      {
        compilerOptions: {
          noEmit: true,
          strict: true,
          noImplicitAny: false,
          skipLibCheck: true,
          target: 'esnext',
          module: 'esnext',
          moduleResolution: 'bundler',
          jsx: 'react-jsx',
          types: [],
          typeRoots: [],
          lib: ['esnext'], // no DOM: it does not exist on the phone
          // The modules the Studio provides, mapped to their declarations. Everything else resolves
          // from the workspace (bundled npm packages); the compiler's import guard covers the rest.
          paths: {
            'react-native': [join(TYPES_ROOT, 'react-native/types_generated/index.d.ts')],
            react: [join(TYPES_ROOT, '@types/react/index.d.ts')],
            'react/jsx-runtime': [join(TYPES_ROOT, '@types/react/jsx-runtime.d.ts')],
            cordis: [join(TYPES_ROOT, 'cordis/lib/index.d.ts')],
            ...NATIVE_PATHS,
          },
          incremental: true,
          tsBuildInfoFile: join(dir, 'tsbuildinfo'),
        },
        files: ['shapeshift-env.d.ts'],
        include: [join(workspace, 'plugins/**/*.ts'), join(workspace, 'plugins/**/*.tsx')],
      },
      null,
      2,
    ),
  );
  const t0 = Date.now();
  const out = await new Promise<string>((done) => {
    execFile(process.execPath, [TSC, '-p', join(dir, 'tsconfig.json'), '--pretty', 'false'], { cwd: workspace, maxBuffer: 1 << 24 }, (_err, stdout, stderr) =>
      done(stdout + stderr),
    );
  });
  const problems: PrecheckProblem[] = [];
  for (const line of out.split('\n')) {
    const m = line.match(/^(.+?)\((\d+),(\d+)\): error (TS\d+): (.*)$/);
    if (m) problems.push({ kind: 'type', file: relative(workspace, resolve(workspace, m[1]!)), line: +m[2]!, col: +m[3]!, code: m[4]!, message: m[5]! });
    else if (/^\S.*error TS\d+/.test(line)) problems.push({ kind: 'type', message: line });
    else if (problems.length && /^\s+/.test(line) && line.trim()) problems.at(-1)!.message += ' ' + line.trim();
  }
  return { ok: problems.length === 0, problems, ms: Date.now() - t0 };
}
