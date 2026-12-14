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

// What an export leaves out (package.json "shapeshift.studioOnly"), and the runtime files it doesn't
// copy (packages/runtime/src apart from the core).
const { files: studioOnly } = require('../package.json').shapeshift.studioOnly as { files: string[] };
const isStudioOnly = (f: string) => studioOnly.some((s) => f === `apps/studio/${s}` || f.startsWith(`apps/studio/${s}/`));
const RUNTIME_LEFT_OUT = /^packages\/runtime\/src\/(?!core\.ts$|data\.ts$|plugin-api\.ts$)/;
// Shared only when the app uses the web view: plugins get it instead of react-native-webview.
const WHEN_USED = ['apps/studio/src/platform/webview.tsx'];

const exportGraph = () => {
  const tsc = join(REPO, 'node_modules', 'typescript', 'bin', 'tsc');
  const out = execFileSync(process.execPath, [tsc, '-p', join(ROOT, 'tsconfig.export.json'), '--listFilesOnly'], { encoding: 'utf8' });
  return out
    .split('\n')
    .filter((f) => f && !f.includes('node_modules'))
    .map((f) => relative(REPO, f));
};

it('reaches no Studio-only file from the app root', () => {
  const files = exportGraph();
  expect(files).toContain('apps/studio/src/studio-shell.export.tsx');
  expect(files).toContain('packages/runtime/src/core.ts');
  expect(files.filter((f) => isStudioOnly(f) || RUNTIME_LEFT_OUT.test(f))).toEqual([]);
});

it('knows every source file: in the export, or listed as Studio-only', () => {
  const inExport = new Set(exportGraph());
  const all = execFileSync('git', ['ls-files', '-co', '--exclude-standard', 'src'], { cwd: ROOT, encoding: 'utf8' })
    .split('\n')
    .filter(Boolean)
    .map((f) => `apps/studio/${f}`);
  const unknown = all.filter((f) => !inExport.has(f) && !isStudioOnly(f) && !WHEN_USED.includes(f) && !/\.export\.tsx?$/.test(f));
  expect(unknown).toEqual([]);
});
