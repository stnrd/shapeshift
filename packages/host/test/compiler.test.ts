// The plugin compiler and its import guard. Ported from the spike's test/compile.mjs.
import { afterAll, describe, expect, it } from 'vitest';
import { CompileError, compilePlugin, ImportError, lowerHelpersForHermes } from '../src/compiler.ts';
import { makeWorkspace, removeWorkspaces } from './helpers.ts';
import { join } from 'node:path';

const nativeManifest = { 'fake-haptics': '14.0.0' }; // "what is in this Studio binary"
const ws = makeWorkspace();
const compile = (fixture: string) => {
  ws.copy(fixture, `plugins/${fixture}.tsx`);
  return compilePlugin(join(ws.dir, 'plugins', fixture, 'index.tsx'), { nativeManifest });
};
afterAll(removeWorkspaces);

describe('compilePlugin', () => {
  it('leaves shared modules as require(), inlines pure-JS packages, outputs CommonJS', async () => {
    const out = await compile('workouts-v1');
    expect(out.imports.shared).toEqual(expect.arrayContaining(['@shapeshift/runtime', 'react-native', 'react/jsx-runtime']));
    expect(out.imports.shared).not.toContain('cordis'); // only `import type`
    expect(out.imports.bundled).toContain('tiny-format');
    expect(out.code).toContain('rep');
    expect(out.code).not.toMatch(/^\s*import\s/m);
    expect(out.code).toContain('require("react-native")');
    expect(out.hash).toMatch(/^[0-9a-f]{16}$/);
  });

  it('gives each version its own content hash', async () => {
    const [v1, v2] = await Promise.all([compile('workouts-v1'), compile('workouts-v2')]);
    expect(v1.hash).not.toBe(v2.hash);
  });

  it('records a native module that is in the Studio binary as external', async () => {
    const out = await compile('uses-available-native');
    expect(out.imports.native).toEqual(['fake-haptics']);
  });

  it.each([
    ['uses-missing-native', 'native-missing'],
    ['uses-node-builtin', 'node-builtin'],
    ['uses-uninstalled', 'not-installed'],
  ])('rejects %s (%s)', async (fixture, kind) => {
    const err = await compile(fixture).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ImportError);
    expect((err as ImportError).problems[0]?.kind).toBe(kind);
  });

  it('tells the agent which native modules it can use instead', async () => {
    const err = (await compile('uses-missing-native').catch((e: unknown) => e)) as Error;
    expect(err.message).toMatch(/"fake-camera" contains native code.*Available native modules: fake-haptics/);
  });

  // esbuild's __copyProps made its getters in a `for (let key ...)` loop. Hermes doesn't give `let` a
  // fresh binding per iteration, so on the phone every React export read the last one: after
  // `import React from 'react'`, useState was "19.3.0". Node is correct here, so check the code.
  it('lowers the esbuild helpers for Hermes (default import of react)', async () => {
    ws.write('default-react', `
      import React, { useState } from 'react'
      export const tag = 'x'
      export default { name: 'default-react', apply() { return [React.version, typeof useState] } }
    `);
    const out = await compilePlugin(join(ws.dir, 'plugins', 'default-react', 'index.tsx'), { nativeManifest });
    const helpers = out.code.slice(0, out.code.search(/^\/\/ /m));
    expect(helpers).toContain('__copyProps');
    expect(helpers).not.toMatch(/for \((let|const) /);
    const react = { version: '19.3.0', useState: () => {} };
    const module = { exports: {} as { default: { apply(): unknown }; tag: string } };
    new Function('module', 'exports', 'require', out.code)(module, module.exports, () => react);
    expect(module.exports.default.apply()).toEqual(['19.3.0', 'function']);
    expect(module.exports.tag).toBe('x');
  });

  it('keeps the plugin code on the same lines when it lowers the helpers (source map)', async () => {
    const helpers = 'var __copyProps = (to, from) => {\n  for (let key of Object.keys(from))\n    Object.defineProperty(to, key, { get: () => from[key] });\n  return to;\n};\n\n';
    const js = helpers + '// plugins/a/index.tsx\nvar a = 1;\n';
    const out = await lowerHelpersForHermes(js);
    expect(out).not.toMatch(/for \(let /);
    expect(out.split('\n').length).toBe(js.split('\n').length);
    expect(out.split('\n').indexOf('// plugins/a/index.tsx')).toBe(js.split('\n').indexOf('// plugins/a/index.tsx'));
    expect(out.endsWith('// plugins/a/index.tsx\nvar a = 1;\n')).toBe(true);
  });

  it('leaves code without esbuild helpers alone', async () => {
    expect(await lowerHelpersForHermes('var a = 1;\n')).toBe('var a = 1;\n');
    expect(await lowerHelpersForHermes('for (let i of x) f(() => i);\n')).toBe('for (let i of x) f(() => i);\n');
    expect(await lowerHelpersForHermes('// plugins/a/index.tsx\nfor (let i of x) f(() => i);\n')).toBe('// plugins/a/index.tsx\nfor (let i of x) f(() => i);\n');
  });

  it('rejects syntax Metro rejects (class static blocks)', async () => {
    await expect(compile('metro-rejects')).rejects.toBeInstanceOf(CompileError);
  });
});
