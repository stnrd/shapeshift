// Builds the pre-check bundle (build/rn-host.js, see entry.ts): React, the real react-native JS with
// the native boundary mocked, react-test-renderer, cordis, @shapeshift/runtime and the smoke runner.
// One artifact, run unchanged on Node (packages/engine/src/worker.ts) and on the Hermes CLI.
import { transformAsync } from '@babel/core';
import { build, type Plugin as EsbuildPlugin } from 'esbuild';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const rnPreset: unknown = require('@react-native/babel-preset');
const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));
export const DEFAULT_BUNDLE = here('../../build/rn-host.js');

const MOCKS: Record<string, string> = {
  'Libraries/TurboModule/TurboModuleRegistry.js': 'TurboModuleRegistry.js',
  'Libraries/NativeComponent/NativeComponentRegistry.js': 'NativeComponentRegistry.js',
  'Libraries/ReactNative/requireNativeComponent.js': 'requireNativeComponent.js',
  'Libraries/Utilities/codegenNativeCommands.js': 'codegenNativeCommands.js',
  'Libraries/ReactNative/UIManager.js': 'UIManager.js',
  'Libraries/BatchedBridge/NativeModules.js': 'NativeModules.js',
  'src/private/setup/setUpDefaultReactNativeEnvironment.js': 'setUpDefaultReactNativeEnvironment.js',
  'Libraries/ReactNative/RendererImplementation.js': 'RendererImplementation.js',
};
const KEEP_RESOLVE_DIR = new Set(['setUpDefaultReactNativeEnvironment.js']);

export async function buildRnHost({ outfile = DEFAULT_BUNDLE, dev = true } = {}) {
  const t0 = Date.now();
  let babelFiles = 0;
  const rnFiles: EsbuildPlugin = {
    name: 'rn-files',
    setup(b) {
      b.onLoad({ filter: /node_modules\/(react-native|@react-native)\/.*\.js$/ }, async (args) => {
        const mock = Object.keys(MOCKS).find((k) => args.path.endsWith('/react-native/' + k));
        if (mock) {
          const file = MOCKS[mock]!;
          return {
            contents: readFileSync(here('native/' + file), 'utf8'),
            loader: 'js',
            resolveDir: KEEP_RESOLVE_DIR.has(file) ? dirname(args.path) : here('native'),
          };
        }
        babelFiles++;
        let src = readFileSync(args.path, 'utf8');
        // RN 0.88.1's preset strips Flow `enum` declarations when flow-strip-types and the enum
        // transform share a pass (Metro avoids this somewhere in its pipeline); lower enums first.
        if (/^\s*(export\s+)?enum\s/m.test(src)) {
          src = (await transformAsync(src, {
            babelrc: false,
            configFile: false,
            filename: args.path,
            sourceType: 'unambiguous',
            plugins: [[require('flow-parser/babel-plugin'), { parseLangTypes: 'flow', reactRuntimeTarget: '19' }], require('babel-plugin-transform-flow-enums')],
          }))!.code!;
        }
        const out = await transformAsync(src, {
          babelrc: false,
          configFile: false,
          filename: args.path,
          sourceType: 'unambiguous',
          compact: false,
          presets: [[rnPreset as never, { dev, unstable_transformProfile: 'hermes-stable', enableBabelRuntime: false, disableImportExportTransform: true }]],
        });
        return { contents: out!.code!, loader: 'js' };
      });
    },
  };
  // Metro turns `require('./x.png')` into an asset registry id; any number will do here.
  const assets: EsbuildPlugin = {
    name: 'assets',
    setup(b) {
      b.onLoad({ filter: /\.(png|jpe?g|gif|webp)$/ }, () => ({ contents: 'module.exports = 1', loader: 'js' }));
    },
  };
  const result = await build({
    entryPoints: [here('entry.ts')],
    outfile,
    bundle: true,
    format: 'iife',
    platform: 'neutral',
    mainFields: ['react-native', 'main'],
    conditions: ['react-native'],
    resolveExtensions: ['.ios.js', '.native.js', '.js', '.ts', '.json'],
    target: 'es2017', // lowered further (lowerForHermes) before it runs on Hermes
    define: { 'process.env.NODE_ENV': JSON.stringify(dev ? 'development' : 'production'), __DEV__: String(dev), global: 'globalThis' },
    logLevel: 'warning',
    metafile: true,
    plugins: [assets, rnFiles],
  });
  const bytes = Object.values(result.metafile.outputs)[0]!.bytes;
  return { outfile, bytes, babelFiles, ms: Date.now() - t0, inputs: Object.keys(result.metafile.inputs).length };
}

const RUNTIME_SRC = dirname(fileURLToPath(import.meta.resolve('@shapeshift/runtime')));
const filesIn = (dir: string) => readdirSync(dir, { withFileTypes: true }).filter((d) => d.isFile()).map((d) => join(dir, d.name));

/**
 * The bundle depends on the Studio's react-native version and on the runtime, so in production it
 * is built once per Studio release. Here: rebuilt when a runtime or pre-check source is newer.
 */
export async function ensureBundle(outfile = DEFAULT_BUNDLE) {
  const built = existsSync(outfile) ? statSync(outfile).mtimeMs : 0;
  const sources = [...filesIn(RUNTIME_SRC), here('./smoke.ts'), here('./entry.ts'), here('./build.ts'), ...filesIn(here('./native'))];
  if (sources.some((f) => statSync(f).mtimeMs > built)) await buildRnHost({ outfile });
  return outfile;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) console.log(await buildRnHost());
