// The plugin compiler.
//
// Turns a plugin entry (TS/TSX/JS) into one CommonJS string that the phone's loader evaluates with
// `new Function('module', 'exports', 'require', code)`. Every bare import is classified:
//   shared         provided by the Studio runtime (react, react-native, cordis, ...); left as require()
//   native         a native module that IS in the Studio binary (capability manifest); left as require()
//   bundled        pure-JS npm package; inlined into the plugin
//   missing native a native module NOT in the binary -> compile error (tier 3, needs a rebuild)
//   native subpath 'pkg/sub' of a native module -> compile error (the Studio only provides 'pkg')

import { build, type BuildResult, type Plugin as EsbuildPlugin } from 'esbuild';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { contentHash } from './hash.ts';
import type { Problem } from './problem.ts';
import type { Target } from './target.ts';

/** Native modules in the Studio binary: name -> version. */
export type NativeManifest = Record<string, string>;

/** Package name from a bare specifier: '@scope/pkg/sub' -> '@scope/pkg', 'pkg/sub' -> 'pkg'. */
export function packageName(spec: string) {
  const parts = spec.split('/');
  return spec.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0]!;
}

const inNodeModules = (file: string) => /(^|[\\/])node_modules[\\/]/.test(file);

/** Find a package directory by walking up node_modules folders from `fromDir`. */
function findPackageDir(name: string, fromDir: string) {
  let dir = fromDir;
  for (;;) {
    const candidate = join(dir, 'node_modules', name);
    if (existsSync(join(candidate, 'package.json'))) return candidate;
    const parent = dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

export class CompileError extends Error {
  readonly problems: Problem[];
  constructor(problems: Problem[]) {
    super(problems.map((p) => p.message).join('\n'));
    this.name = 'CompileError';
    this.problems = problems;
  }
}

export class ImportError extends Error {
  readonly problems: Problem[];
  constructor(problems: Problem[]) {
    super(problems.map((p) => p.message).join('\n'));
    this.name = 'ImportError';
    this.problems = problems;
  }
}

function transformPlugin(target: Target, nativeManifest: NativeManifest, root?: string): EsbuildPlugin {
  return {
    name: 'target-transform',
    setup(b) {
      b.onLoad({ filter: /\.[cm]?[jt]sx?$/ }, async (args) => {
        try {
          return { contents: await target.transform({ path: root ? relative(root, args.path) : args.path, source: readFileSync(args.path, 'utf8') }, nativeManifest), loader: 'js' };
        } catch (e) {
          return { errors: [{ text: String((e as Error).message).split('\n')[0]!.replace(/^[^:]*: /, ''), detail: e }] };
        }
      });
    },
  };
}

/**
 * The compiled code names each of the plugin's own files in a `// <path>` comment, with the
 * absolute path it was compiled in. The same source in another folder (the copy the phone keeps,
 * the seed in the Studio, a project, a temporary directory) is the same plugin, so it is named by
 * its place in the project instead: `// plugins/<name>/<file>`. That also makes the hash a hash of
 * the code alone, and not of where it happens to live.
 */
function localPaths(code: string) {
  return code.replace(/^\/\/ (.+)$/gm, (line, file: string) => {
    const m = /(?:^|[\\/])(plugins[\\/][^\\/\n]+(?:[\\/][^\\/\n]+)+)$/.exec(file);
    return m ? '// ' + m[1]!.replace(/\\/g, '/') : line;
  });
}

export interface CompileOptions {
  /** The native modules the code may import. Default: none. */
  nativeManifest?: NativeManifest | undefined;
}

export interface CompiledPlugin {
  code: string;
  hash: string;
  bytes: number;
  /** The source map, to symbolicate stack traces from the device. */
  map: string;
  /** bundled: the npm packages the plugin's own files import, without what those depend on. */
  imports: { shared: string[]; native: string[]; bundled: string[] };
  /** The project's own files in the bundle (absolute, real paths): no npm packages. */
  files: string[];
}

export async function compilePlugin(entry: string, target: Target, { nativeManifest: manifest = {}, alone = false }: CompileOptions & {
  /**
   * The entry's folder is temporary and holds code from outside: leave the folder's name out of the
   * result (so the same source has the same hash), and let only the entry import a file. Otherwise the
   * code could bring in any file on this computer.
   */
  alone?: boolean;
} = {}): Promise<CompiledPlugin> {
  const shared = new Set(target.shared);
  const imports = { shared: new Set<string>(), native: new Set<string>(), bundled: new Set<string>() };
  const problems: Problem[] = [];

  const guard: EsbuildPlugin = {
    name: 'shapeshift-import-guard',
    setup(b) {
      if (alone) {
        b.onResolve({ filter: /^[./]/ }, (args) => {
          if (args.kind === 'entry-point' || args.importer === entry || inNodeModules(args.importer)) return undefined;
          problems.push({ kind: 'file-import', module: args.path, importer: args.importer, message: `"${args.path}" is another file. The code has to be one file (imported by ${args.importer}).` });
          return { path: args.path, external: true };
        });
      }
      b.onResolve({ filter: /^[^./]/ }, (args) => {
        if (args.path.startsWith('node:')) {
          problems.push({
            kind: 'node-builtin',
            module: args.path,
            importer: args.importer,
            message: `"${args.path}" is a Node built-in and does not exist on the device (imported by ${args.importer}).`,
          });
          return { path: args.path, external: true };
        }
        const name = packageName(args.path);
        if (shared.has(args.path) || shared.has(name)) {
          imports.shared.add(args.path);
          return { path: args.path, external: true };
        }
        if (name in manifest) {
          // The Studio provides each native module by its package name only (the runtime's module map).
          if (args.path !== name) {
            problems.push({
              kind: 'native-subpath',
              module: args.path,
              importer: args.importer,
              message: `"${args.path}": import from "${name}" itself; the Studio has no other entry points of its native modules (imported by ${args.importer}).`,
            });
          }
          imports.native.add(name);
          return { path: args.path, external: true };
        }
        const dir = findPackageDir(name, args.resolveDir);
        if (!dir) {
          problems.push({
            kind: 'not-installed',
            module: name,
            importer: args.importer,
            message: `"${name}" is not installed in the project (imported by ${args.importer}).`,
          });
          return { path: args.path, external: true };
        }
        if (target.isNative(dir)) {
          problems.push({
            kind: 'native-missing',
            module: name,
            importer: args.importer,
            message:
              `"${name}" contains native code that is not in this Studio build. ` +
              `Available native modules: ${Object.keys(manifest).join(', ') || '(none)'}. ` +
              `Use one of those (load its skill first: same name as the package), a pure-JS alternative, ` +
              `or request a Studio rebuild (tier 3).`,
          });
          return { path: args.path, external: true };
        }
        if (!inNodeModules(args.importer)) imports.bundled.add(name);
        return undefined; // let esbuild resolve + inline it
      });
    },
  };

  let result: BuildResult<{ write: false; metafile: true }>;
  try {
    result = await build({
      entryPoints: [entry],
      ...(alone && { absWorkingDir: dirname(entry) }),
      outfile: 'plugin.js',
      bundle: true,
      write: false,
      format: 'cjs',
      platform: 'neutral',
      mainFields: [...target.mainFields],
      conditions: [...target.conditions],
      target: 'esnext', // the target's transform decides the syntax; esbuild only resolves and bundles
      jsx: 'automatic',
      sourcemap: 'external',
      metafile: true,
      logLevel: 'silent',
      plugins: [guard, transformPlugin(target, manifest, alone ? dirname(entry) : undefined)],
    });
  } catch (e) {
    if (problems.length) throw new ImportError(problems);
    const errors = (e as { errors?: { text: string; location?: { file?: string } | null }[] }).errors ?? [{ text: String((e as Error).message) }];
    throw new CompileError(
      errors.map((er) => ({ kind: 'syntax', file: er.location?.file, message: `${er.location?.file ?? entry}: ${er.text}` })),
    );
  }

  if (problems.length) throw new ImportError(problems);

  // esbuild puts `"use strict";` in front when the plugin's folder sits under a package.json with
  // "type": "module" (the seed in this repo does, a project does not). The same source must compile
  // to the same code wherever it lives (the floor the phone ships equals what the host sends), so
  // the banner goes: the loader runs the code as a function body, and a plugin that wants strict
  // mode says so itself.
  const js = result.outputFiles.find((f) => f.path.endsWith('.js'))!.text.replace(/^"use strict";\n/, '');
  const map = result.outputFiles.find((f) => f.path.endsWith('.map'))!.text;
  const code = localPaths(await target.finish(js.replace(/\n\/\/# sourceMappingURL=.*\n?$/, '\n')));
  return {
    code,
    hash: contentHash(code),
    bytes: Buffer.byteLength(code),
    map,
    imports: {
      shared: [...imports.shared].sort(),
      native: [...imports.native].sort(),
      bundled: [...imports.bundled].sort(),
    },
    files: Object.keys(result.metafile.inputs)
      .filter((f) => !inNodeModules(f) && existsSync(f))
      .map((f) => realpathSync(f))
      .sort(),
  };
}
