// The engine can be used without the host: a chat, a service or another tool brings its own idea of
// projects, agents and phones. So nothing in src may import those.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

const src = fileURLToPath(new URL('../src/', import.meta.url));
const files = readdirSync(src, { recursive: true, encoding: 'utf8' }).filter((f) => /\.[jt]s$/.test(f));
const importsOf = (file: string) =>
  [...readFileSync(join(src, file), 'utf8').matchAll(/(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire(?:\.resolve)?\(\s*)['"]([^'"]+)['"]/g)].map((m) => m[1]!);

it('imports nothing of the host, git or the network', () => {
  expect(files).toContain('compiler.ts');
  const found = files.flatMap((f) =>
    importsOf(f)
      .filter((i) => /^@shapeshift\/(host|export)\b|(^|\/)(host|export)\/|^ws$|^node:(http|https|net|child_process)$/.test(i))
      .map((i) => `${f}: ${i}`),
  );
  // The type check runs tsc as a program of its own.
  expect(found).toEqual(['precheck/typecheck.ts: node:child_process']);
});
