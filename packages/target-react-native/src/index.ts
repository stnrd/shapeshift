// The React Native target: how the engine compiles, type checks and test renders code that runs in
// the Studio, or in an app exported from it.
import type { Target } from '@shapeshift/engine';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { view } from './view.ts';
import { NATIVE_MODULES } from './native.ts';
import { ensureBundle } from './precheck/build.ts';
import { lowerHelpersForHermes, transform } from './transform.ts';

// Types resolve from this package's node_modules, not the project (the project has none).
const TYPES_ROOT = dirname(dirname(createRequire(import.meta.url).resolve('react-native/package.json')));

/** Heuristic: does this npm package carry native code? */
function isNative(pkgDir: string) {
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

export { viewInstructions } from './view.ts';

export const reactNative: Target = {
  id: 'react-native',
  shared: ['react', 'react/jsx-runtime', 'react-native', 'cordis', '@shapeshift/runtime'],
  mainFields: ['react-native', 'module', 'main'],
  conditions: ['react-native'],
  isNative,
  transform,
  finish: lowerHelpersForHermes,
  types: () => ({
    env: fileURLToPath(new URL('./precheck/plugin-env.d.ts', import.meta.url)),
    paths: {
      'react-native': [join(TYPES_ROOT, 'react-native/types_generated/index.d.ts')],
      react: [join(TYPES_ROOT, '@types/react/index.d.ts')],
      'react/jsx-runtime': [join(TYPES_ROOT, '@types/react/jsx-runtime.d.ts')],
      cordis: [join(TYPES_ROOT, 'cordis/lib/index.d.ts')],
      // The native modules in the Studio binary, mapped to the declarations their package.json points at.
      ...Object.fromEntries(
        Object.keys(NATIVE_MODULES).map((name) => {
          const dir = join(TYPES_ROOT, name);
          const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as { types?: string; typings?: string };
          return [name, [join(dir, pkg.types ?? pkg.typings ?? 'index.d.ts')]];
        }),
      ),
    },
  }),
  view,
  testBundle: ensureBundle,
};
