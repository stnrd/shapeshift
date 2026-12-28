// Source code -> what Hermes, the phone's JavaScript engine, runs: what Metro does for the Studio's
// own code, for code that is loaded at runtime.
// Referenced, so packages that import this one find it too.
/// <reference path="./babel-plugins.d.ts" />
import { transformAsync } from '@babel/core';
import blockScoping from '@babel/plugin-transform-block-scoping';
import type { NativeManifest } from '@shapeshift/engine';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';

// Hermes (RN 0.88, Hermes 260318099) does not give let/const a fresh binding per loop iteration
// unless ES6BlockScoping is enabled, which it is not by default (also not for eval). Metro hides
// this by running @babel/plugin-transform-block-scoping over all code; code loaded at runtime
// bypasses Metro, so the same transform is applied here, by the preset and to esbuild's helpers.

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

// Per-file variant, as Metro does it: each source file goes through the preset once and the result
// is cached by content hash, so an agent edit only re-transforms the edited files.
const fileCache = new Map<string, string>(); // process-wide; a disk cache would go next to the bundle cache

export async function transform({ path, source }: { path: string; source: string }, nativeManifest: NativeManifest) {
  const worklets = WORKLETS in nativeManifest;
  const key = createHash('sha256').update(PRESET_KEY).update(worklets ? WORKLETS_KEY : '').update(path).update(source).digest('hex');
  let code = fileCache.get(key);
  if (code === undefined) {
    code = (await transformAsync(source, {
      babelrc: false,
      configFile: false,
      filename: path,
      sourceType: 'unambiguous',
      sourceMaps: 'inline',
      compact: false,
      // keep ESM so esbuild can bundle and tree-shake; everything else as Metro does
      presets: [[rnPreset as never, { ...RN_PRESET_OPTS, disableImportExportTransform: true }]],
      ...(worklets ? { envName: 'production', plugins: [workletsPlugin as never] } : {}),
    }))!.code!;
    if (fileCache.size >= 1000) fileCache.clear(); // a service compiles new cards all day
    fileCache.set(key, code);
  }
  return code;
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
