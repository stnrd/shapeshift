// Pre-check 1: type check the project plugins (or a view, see view.ts) against the types of what the app provides (the
// target's: the real React Native types and the plugin API).
// Uses TypeScript 7 (the native tsc). Settings aim at real bugs, not style: strict null checks on,
// implicit any allowed (agents write `ctx: any` a lot).
import { execFile } from 'node:child_process';
import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, relative, resolve } from 'node:path';
import type { Problem } from './problem.ts';
import type { Target } from './target.ts';

const require = createRequire(import.meta.url);
const TSC = join(dirname(require.resolve('typescript/package.json')), 'bin/tsc');

export async function typecheck(projectDir: string, types: ReturnType<Target['types']>, include = ['plugins/**/*.ts', 'plugins/**/*.tsx']) {
  const project = resolve(projectDir);
  const dir = join(project, '.shapeshift/types');
  mkdirSync(dir, { recursive: true });
  copyFileSync(types.env, join(dir, 'shapeshift-env.d.ts'));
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
          // The modules the app provides, mapped to their declarations. Everything else resolves
          // from the project (bundled npm packages); the compiler's import guard covers the rest.
          paths: types.paths,
          // Cordis ships its declarations as .ts files that import each other with the extension
          // ('./context.ts'); without this their re-exports are lost, and every use of ctx.… in a
          // plugin (and in the runtime the plugin API's types come from) would be an error.
          allowImportingTsExtensions: true,
          incremental: true,
          tsBuildInfoFile: join(dir, 'tsbuildinfo'),
        },
        files: ['shapeshift-env.d.ts'],
        include: include.map((glob) => join(project, glob)),
      },
      null,
      2,
    ),
  );
  const t0 = Date.now();
  const out = await new Promise<string>((done) => {
    execFile(process.execPath, [TSC, '-p', join(dir, 'tsconfig.json'), '--pretty', 'false'], { cwd: project, maxBuffer: 1 << 24 }, (_err, stdout, stderr) =>
      done(stdout + stderr),
    );
  });
  const problems: Problem[] = [];
  for (const line of out.split('\n')) {
    const m = line.match(/^(.+?)\((\d+),(\d+)\): error (TS\d+): (.*)$/);
    if (m) problems.push({ kind: 'type', file: relative(project, resolve(project, m[1]!)), line: +m[2]!, col: +m[3]!, code: m[4]!, message: m[5]! });
    else if (/^\S.*error TS\d+/.test(line)) problems.push({ kind: 'type', message: line });
    else if (problems.length && /^\s+/.test(line) && line.trim()) problems.at(-1)!.message += ' ' + line.trim();
  }
  return { ok: problems.length === 0, problems, ms: Date.now() - t0 };
}
