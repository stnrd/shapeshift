// The plugin compiler.
//
// Turns a plugin entry (TS/TSX/JS) into one CommonJS string that the phone's loader evaluates with
// `new Function('module', 'exports', 'require', code)`. Every bare import is classified:
//   shared         provided by the Studio runtime (react, react-native, cordis, ...); left as require()
//   native         a native module that IS in the Studio binary (capability manifest); left as require()
//   bundled        pure-JS npm package; inlined into the plugin
//   missing native a native module NOT in the binary -> compile error (tier 3, needs a rebuild)
//   native subpath 'pkg/sub' of a native module -> compile error (the Studio only provides 'pkg')

// Referenced, so packages that import the engine find it too.
/// <reference path="./babel-plugins.d.ts" />
import { transformAsync } from '@babel/core';
import blockScoping from '@babel/plugin-transform-block-scoping';
import { build, type BuildResult, type Plugin as EsbuildPlugin } from 'esbuild';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { contentHash } from './hash.ts';

export const DEFAULT_SHARED = ['react', 'react/jsx-runtime', 'react-native', 'cordis', '@shapeshift/runtime'];

/** Native modules in the Studio binary: name -> version. */
export type NativeManifest = Record<string, string>;

export interface Problem {
  kind: string;
  message: string;
  module?: string;
  importer?: string;
  file?: string | undefined;
}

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

/** Heuristic: does this npm package carry native code? */
export function isNativePackage(pkgDir: string | null) {
  if (!pkgDir) return false;
  const pkg = JSON.parse(readFileSync(join(pkgDir, 'package.json'), 'utf8')) as { codegenConfig?: unknown };
  return Boolean(
    pkg.codegenConfig ||
      existsSync(join(pkgDir, 'expo-module.config.json')) ||
      existsSync(join(pkgDir, 'react-native.config.js')) ||
      existsSync(join(pkgDir, 'android')) ||
      existsSync(join(pkgDir, 'ios')) ||
      readdirSync(pkgDir).some((f) => f.endsWith('.podspec')),
  );
}

/**
 * Hermes (RN 0.88, Hermes 260318099) does not give let/const a fresh binding per loop iteration
 * unless ES6BlockScoping is enabled, which it is not by default (also not for eval). Metro hides
 * this by running @babel/plugin-transform-block-scoping over all code; code loaded at runtime
 * bypasses Metro, so the same transform is applied here.
 */
export async function lowerForHermes(code: string) {
  const out = await transformAsync(code, {
    babelrc: false,
    configFile: false,
    compact: false,
    sourceType: 'script',
    inputSourceMap: true as never,
    sourceMaps: 'inline',
    plugins: [blockScoping],
  });
  return out!.code!;
}

/**
 * The per-file pipeline lowers each source file, but not the helpers esbuild puts above them
 * (__toESM, __copyProps, ...). __copyProps makes one getter per export in a `for (let key ...)`
 * loop, so on Hermes every getter read the last key: after `import React from 'react'`,
 * `useState` was React.version ("19.3.0 is not a function"). Lowers just that prelude, on the
 * same lines, so the source map of the files below stays valid.
 */
export async function lowerHelpersForHermes(js: string) {
  const start = js.search(/^\/\/ /m); // esbuild's "// <path>" comment above the first file
  if (start <= 0) return js;
  const prelude = js.slice(0, start);
  const out = await transformAsync(prelude, {
    babelrc: false,
    configFile: false,
    sourceType: 'script',
    retainLines: true,
    plugins: [blockScoping],
  });
  const lowered = out!.code!;
  const extra = prelude.split('\n').length - lowered.split('\n').length;
  if (extra < 0) throw new Error('lowerHelpersForHermes: the lowered helpers take more lines than before');
  return lowered + '\n'.repeat(extra) + js.slice(start);
}

// Same Babel preset Metro runs over every file of the Studio app (RN 0.88.1, release, Hermes
// profile). Helpers are inlined because @babel/runtime/helpers/* are not guaranteed to be in the
// Studio bundle. NOTE: an Expo Studio uses babel-preset-expo (which wraps this preset); the
// compiler must use whatever preset the Studio itself was built with.
const rnPreset: unknown = createRequire(import.meta.url)('@react-native/babel-preset');
const RN_PRESET_OPTS = { dev: false, unstable_transformProfile: 'hermes-stable', enableBabelRuntime: false };
const PRESET_KEY = 'rn-preset@0.88.1:' + JSON.stringify(RN_PRESET_OPTS);

// Reanimated / gesture-handler callbacks run on the UI thread as worklets: the Worklets Babel
// plugin turns them into code strings the UI runtime can evaluate, as it does for the Studio's own
// bundle (apps/studio/babel.config.js). Only when the Studio has react-native-worklets, and it must
// be the same version as in the binary (dev builds of the Studio throw on a mismatch). The
// 'production' env leaves out source locations (host paths), stack details and the version stamp.
const WORKLETS = 'react-native-worklets';
const workletsPlugin: unknown = createRequire(import.meta.url)('react-native-worklets/plugin');
const WORKLETS_VERSION = (createRequire(import.meta.url)('react-native-worklets/package.json') as { version: string }).version;
const WORKLETS_KEY = `worklets@${WORKLETS_VERSION}:production`;

/** Whole-bundle variant (kept for comparison): esbuild output is already CJS. */
export async function lowerWithRnPreset(code: string) {
  const out = await transformAsync(code, {
    babelrc: false,
    configFile: false,
    sourceType: 'script',
    filename: 'plugin.js',
    inputSourceMap: true as never,
    sourceMaps: 'inline',
    presets: [[rnPreset as never, { ...RN_PRESET_OPTS, disableImportExportTransform: true }]],
  });
  return out!.code!;
}

// Per-file variant, as Metro does it: each source file goes through the preset once and the result
// is cached by content hash, so an agent edit only re-transforms the edited files.
const fileCache = new Map<string, string>(); // process-wide; a disk cache would go next to the bundle cache
export const cacheStats = { hits: 0, misses: 0 };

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

function rnPresetPlugin(worklets: boolean): EsbuildPlugin {
  return {
    name: 'rn-preset-per-file',
    setup(b) {
      b.onLoad({ filter: /\.[cm]?[jt]sx?$/ }, async (args) => {
        const src = readFileSync(args.path, 'utf8');
        const key = createHash('sha256').update(PRESET_KEY).update(worklets ? WORKLETS_KEY : '').update(args.path).update(src).digest('hex');
        let code = fileCache.get(key);
        if (code === undefined) {
          cacheStats.misses++;
          try {
            code = (await transformAsync(src, {
              babelrc: false,
              configFile: false,
              filename: args.path,
              sourceType: 'unambiguous',
              sourceMaps: 'inline',
              compact: false,
              // keep ESM so esbuild can bundle and tree-shake; everything else as Metro does
              presets: [[rnPreset as never, { ...RN_PRESET_OPTS, disableImportExportTransform: true }]],
              ...(worklets ? { envName: 'production', plugins: [workletsPlugin as never] } : {}),
            }))!.code!;
          } catch (e) {
            return { errors: [{ text: String((e as Error).message).split('\n')[0]!.replace(/^[^:]*: /, ''), detail: e }] };
          }
          fileCache.set(key, code);
        } else cacheStats.hits++;
        return { contents: code, loader: 'js' };
      });
    },
  };
}

export type Pipeline = 'rn-preset' | 'rn-preset-bundle' | 'esbuild-es2017';

export interface CompileOptions {
  /** Modules the runtime provides. */
  shared?: string[];
  nativeManifest?: NativeManifest;
  /**
   * rn-preset (default): every file goes through the RN Babel preset (cached per file, like Metro),
   *   esbuild only resolves and bundles (target esnext). Source map returned separately.
   * rn-preset-bundle: esbuild bundles, then the preset runs once over the whole bundle.
   * esbuild-es2017: the v0.3 pipeline (esbuild lowers to es2017, then Babel block scoping only).
   */
  pipeline?: Pipeline;
}

export interface CompiledPlugin {
  code: string;
  hash: string;
  bytes: number;
  /** null when inlined; otherwise kept host-side to symbolicate device stack traces. */
  map: string | null;
  pipeline: Pipeline;
  /** bundled: the npm packages the plugin's own files import, without what those depend on. */
  imports: { shared: string[]; native: string[]; bundled: string[] };
  /** The project's own files in the bundle (absolute, real paths): no npm packages. */
  files: string[];
}

export async function compilePlugin(entry: string, opts: CompileOptions = {}): Promise<CompiledPlugin> {
  const shared = new Set(opts.shared ?? DEFAULT_SHARED);
  const manifest = opts.nativeManifest ?? {};
  const imports = { shared: new Set<string>(), native: new Set<string>(), bundled: new Set<string>() };
  const problems: Problem[] = [];
  const pipeline = opts.pipeline ?? 'rn-preset';

  const guard: EsbuildPlugin = {
    name: 'shapeshift-import-guard',
    setup(b) {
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
        if (isNativePackage(dir)) {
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

  const perFile = pipeline === 'rn-preset';
  let result: BuildResult<{ write: false; metafile: true }>;
  try {
    result = await build({
      entryPoints: [entry],
      outfile: 'plugin.js',
      bundle: true,
      write: false,
      format: 'cjs',
      platform: 'neutral',
      mainFields: ['react-native', 'module', 'main'],
      conditions: ['react-native'],
      // es2017: lowers async generators. Hermes rejects them in eval'd code unless the runtime
      // enables EnableAsyncGenerators (off by default; RN normally relies on Babel for this).
      target: pipeline === 'esbuild-es2017' ? 'es2017' : 'esnext',
      jsx: 'automatic',
      sourcemap: perFile ? 'external' : 'inline',
      metafile: true,
      logLevel: 'silent',
      plugins: perFile ? [guard, rnPresetPlugin(WORKLETS in manifest)] : [guard],
    });
  } catch (e) {
    if (problems.length) throw new ImportError(problems);
    const errors = (e as { errors?: { text: string; location?: { file?: string } | null }[] }).errors ?? [{ text: String((e as Error).message) }];
    throw new CompileError(
      errors.map((er) => ({ kind: 'syntax', file: er.location?.file, message: `${er.location?.file ?? entry}: ${er.text}` })),
    );
  }

  if (problems.length) throw new ImportError(problems);

  const js = result.outputFiles.find((f) => f.path.endsWith('.js'))!.text;
  const map = perFile ? result.outputFiles.find((f) => f.path.endsWith('.map'))!.text : null;
  const code = perFile
    ? await lowerHelpersForHermes(js.replace(/\n\/\/# sourceMappingURL=.*\n?$/, '\n'))
    : pipeline === 'rn-preset-bundle'
      ? await lowerWithRnPreset(js)
      : await lowerForHermes(js);
  return {
    code,
    hash: contentHash(code),
    bytes: Buffer.byteLength(code),
    map,
    pipeline,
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
