// The plugin compiler and its import guard. Ported from the spike's test/compile.mjs.
import { afterAll, describe, expect, it } from 'vitest';
import { CompileError, compilePlugin, ImportError } from '../src/compiler.ts';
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

  it('rejects syntax Metro rejects (class static blocks)', async () => {
    await expect(compile('metro-rejects')).rejects.toBeInstanceOf(CompileError);
  });
});
