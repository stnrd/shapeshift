/// <reference types="node" />
// An export build leaves the Studio out (docs/export.md §4.3): App.tsx imports ./studio-shell,
// which is studio-shell.export.tsx in an export build. tsconfig.export.json resolves files the way
// Metro's export mode does, so the files it reaches are the export's own code. None of them may
// be Studio-only: the chat, pairing and state, the demo host, or the runtime's loader and device
// link.
import { execFileSync } from 'child_process';
import { join, relative } from 'path';

const ROOT = join(__dirname, '..');
const REPO = join(ROOT, '../..');

const STUDIO_ONLY = [
  /^apps\/studio\/src\/studio-shell\.tsx$/,
  /^apps\/studio\/src\/(state|demo|i18n)\//,
  /^apps\/studio\/src\/ui\/(sheet|screens|components)\//,
  /^apps\/studio\/src\/platform\/(?!data-storage\.ts$)/,
  /^packages\/runtime\/src\/(?!core\.ts$|data\.ts$|plugin-api\.ts$)/,
];

it('reaches no Studio-only file from the app root', () => {
  const tsc = join(REPO, 'node_modules', 'typescript', 'bin', 'tsc');
  const out = execFileSync(process.execPath, [tsc, '-p', join(ROOT, 'tsconfig.export.json'), '--listFilesOnly'], { encoding: 'utf8' });
  const files = out
    .split('\n')
    .filter((f) => f && !f.includes('node_modules'))
    .map((f) => relative(REPO, f));
  expect(files).toContain('apps/studio/src/studio-shell.export.tsx');
  expect(files).toContain('packages/runtime/src/core.ts');
  expect(files.filter((f) => STUDIO_ONLY.some((re) => re.test(f)))).toEqual([]);
});
