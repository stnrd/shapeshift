// The engine can be used without the host, and with another target than React Native: a chat, a
// service or another tool brings its own idea of projects, agents and phones. So src may only import
// its own files, Node, and the two tools it runs.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

const src = fileURLToPath(new URL('../src/', import.meta.url));
const files = readdirSync(src, { recursive: true, encoding: 'utf8' }).filter((f) => /\.[jt]s$/.test(f));
// Statements at the start of a line (not words in a message), import() and require().
const IMPORTS = /^import\s+['"]([^'"]+)['"]|^(?:import|export)\b[^'"]*?\bfrom\s+['"]([^'"]+)['"]|\b(?:import|require(?:\.resolve)?)\(\s*['"]([^'"]+)['"]/gm;
const importsOf = (file: string) => [...readFileSync(join(src, file), 'utf8').matchAll(IMPORTS)].map((m) => (m[1] ?? m[2] ?? m[3])!);

it('imports only its own files, Node, esbuild and TypeScript', () => {
  expect(files).toContain('compiler.ts');
  const outside = new Set(files.flatMap(importsOf).filter((i) => !/^\.\/[\w-]+\.ts$/.test(i)));
  expect([...outside].sort()).toEqual([
    'esbuild',
    'node:child_process', // tsc is a program of its own
    'node:crypto',
    'node:fs',
    'node:module',
    'node:os', // the folder for temporary files
    'node:path',
    'node:url',
    'node:worker_threads',
    'typescript/package.json',
  ]);
});
