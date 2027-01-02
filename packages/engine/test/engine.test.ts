// The engine with a target of its own, a few lines of plain JavaScript: no React Native, no React.
// The React Native target's tests cover the real compiler and checks.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, expect, it } from 'vitest';
import { createEngine, type Target, type TestRender } from '../src/index.ts';

const root = mkdtempSync(join(tmpdir(), 'shapeshift-engine-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const env = join(root, 'env.d.ts');
writeFileSync(env, "declare module 'cards' { export function show(text: string): void }\n");
const bundle = join(root, 'bundle.js');
// Runs each plugin and reports what it shows.
writeFileSync(
  bundle,
  `globalThis.ShapeshiftPrecheck = { async precheck({ plugins }) {
    const screens = {}, problems = [];
    for (const { name, code } of plugins) {
      try { new Function('module', 'exports', 'require', code)({ exports: {} }, {}, () => ({ show: (t) => { screens[name] = t; } })); }
      catch (e) { problems.push({ kind: 'render', plugin: name, message: e.message }); }
    }
    return { ok: !problems.length, problems, screens, nativeCalls: [] };
  } };`,
);
const seen: string[] = [];
const cards: Target = {
  id: 'cards',
  shared: ['cards'],
  mainFields: ['main'],
  conditions: [],
  isNative: () => false,
  async transform({ path, source }) {
    seen.push(path);
    return source.replaceAll('HELLO', '"hello"');
  },
  finish: async (code) => code + '// finished\n',
  types: () => ({ env, paths: {} }),
  testBundle: async () => bundle,
};

let n = 0;
function project(plugins: Record<string, string>) {
  const dir = join(root, String(n++));
  for (const [name, source] of Object.entries(plugins)) {
    mkdirSync(join(dir, 'plugins', name), { recursive: true });
    writeFileSync(join(dir, 'plugins', name, 'index.ts'), source);
  }
  return dir;
}

it('compiles, type checks and test renders with what the target says', async () => {
  const dir = project({ a: "import { show } from 'cards'\nshow('one')\n", b: "import { show } from 'cards'\nshow(2)\n", c: "import { show } from 'cards'\nshow('x')\nthrow new Error('broken')\n" });
  const r = await createEngine({ target: cards }).build({ dir });
  expect(Object.values(r.plugins).map((p) => p.ok)).toEqual([true, true, true]);
  expect(r.plugins.a).toMatchObject({ imports: { shared: ['cards'], native: [], bundled: [] }, code: expect.stringMatching(/\/\/ finished\n$/) });
  expect(r.screens).toMatchObject({ a: 'one' });
  expect(r.problems.map((p) => [p.kind, p.file ?? p.plugin])).toEqual([
    ['type', 'plugins/b/index.ts'],
    ['render', 'c'],
  ]);
  expect(r.ok).toBe(false);
});

it("uses the target's transform, and compiles each plugin once", async () => {
  seen.length = 0;
  const dir = project({ a: "import { show } from 'cards'\nshow(HELLO)\n" });
  const r = await createEngine({ target: cards }).build({ dir });
  expect(r.screens).toEqual({ a: 'hello' });
  expect(seen).toHaveLength(1);
});

it('compiles the same plugin to the same code wherever its folder is', async () => {
  // Where a folder sits decides what esbuild knows about the packages around it (a package.json
  // with "type": "module", an installed react). The floor the phone ships and what the host sends a
  // project must be the same plugin, so neither may leak into the code.
  const source = "import { show } from 'cards'\nshow('same')\n";
  const plain = project({ a: source });
  const asModule = project({ a: source });
  writeFileSync(join(asModule, 'package.json'), JSON.stringify({ name: 'p', type: 'module' }));
  const one = await createEngine({ target: cards }).compile(join(plain, 'plugins', 'a', 'index.ts'));
  const other = await createEngine({ target: cards }).compile(join(asModule, 'plugins', 'a', 'index.ts'));
  expect(other.code).toBe(one.code);
  expect(other.hash).toBe(one.hash);
  expect(one.code).not.toMatch(/^"use strict";/);
});

it('refuses a module the target does not provide', async () => {
  const r = await createEngine({ target: cards }).build({ dir: project({ a: "import 'react-native'\n" }), check: false });
  expect(r.plugins.a).toMatchObject({ ok: false, problems: [{ kind: 'not-installed', module: 'react-native', plugin: 'a' }] });
});

it('stops a test render that never returns', async () => {
  const r = await createEngine({ target: cards }).build({ dir: project({ a: 'for (;;) {}\n' }), timeoutMs: 300 });
  expect(r.problems.map((p) => p.kind)).toEqual(['timeout'] satisfies TestRender['problems'][number]['kind'][]);
});
