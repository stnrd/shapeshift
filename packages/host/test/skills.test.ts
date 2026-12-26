// Native modules as agent skills: one skill per module in the build, in the folder the agent reads
// skills from (kept out of git), and a short list of them in the project's AGENTS.md.
import { NATIVE_MODULES } from '@shapeshift/target-react-native/native';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { excludeFromGit, nativeModulesSection, skillsFor } from '../src/agent/skills.ts';
import { createChat } from '../src/chat.ts';
import { createHost, type Host } from '../src/host.ts';
import { fakeBackend, makeProject, removeProjects } from './helpers.ts';

let host: Host | undefined;
afterEach(async () => {
  await host?.close();
  host = undefined;
  removeProjects();
});

it('ships a skill for every native module in the Studio build', () => {
  expect(skillsFor(NATIVE_MODULES).map((s) => s.name)).toEqual(['frontend-design', ...Object.keys(NATIVE_MODULES)]);
  for (const s of skillsFor(NATIVE_MODULES)) {
    expect(s.description.length).toBeGreaterThan(40);
    expect(s.title).not.toMatch(/[()]/);
  }
});

it('puts the skills in the project and lists them in AGENTS.md', async () => {
  const ws = makeProject({ fingerprint: { runtime: 'studio-0.1' }, nativeManifest: { ...NATIVE_MODULES, 'fake-module': '1.0.0' } });
  host = await createHost({ dir: ws.dir });
  mkdirSync(join(ws.dir, '.claude', 'skills', 'removed-module'), { recursive: true }); // from an older build
  createChat({ host, backend: fakeBackend([]) });

  const skills = join(ws.dir, '.claude', 'skills');
  expect(readdirSync(skills).sort()).toEqual(['frontend-design', ...Object.keys(NATIVE_MODULES)].sort()); // no skill for fake-module, old one gone
  expect(readFileSync(join(skills, 'react-native-vision-camera', 'SKILL.md'), 'utf8')).toMatch(/^---\nname: react-native-vision-camera\n/);

  const agents = readFileSync(join(ws.dir, 'AGENTS.md'), 'utf8');
  expect(agents).not.toContain('{{native-modules}}');
  expect(agents).toContain('- Camera: `react-native-vision-camera` 5.2.4');
  expect(agents).toContain('- Barcode and QR scanning: `react-native-vision-camera-barcode-scanner` 5.2.4');
  expect(agents).toContain('- Haptics: `react-native-haptic-feedback` 3.0.0');
  expect(agents).toContain('load the `frontend-design` skill');
  expect(agents).not.toContain('useBarcodeScannerOutput'); // the API is in the skill, not in every prompt

  // Not part of the checkpoints.
  expect(execFileSync('git', ['status', '--porcelain', '--', '.claude'], { cwd: ws.dir, encoding: 'utf8' })).toBe('');

  // A skill is replaced as a whole: files an older version had don't linger.
  writeFileSync(join(skills, 'react-native-vision-camera', 'OLD.md'), 'v4 API');
  createChat({ host, backend: fakeBackend([]) });
  expect(existsSync(join(skills, 'react-native-vision-camera', 'OLD.md'))).toBe(false);
  expect(readFileSync(join(ws.dir, '.git', 'info', 'exclude'), 'utf8').split('\n').filter((l) => l === '.claude/')).toHaveLength(1); // once
});

it('leaves a folder that is not a git repository alone', () => {
  const dir = mkdtempSync(join(tmpdir(), 'shapeshift-nogit-'));
  try {
    excludeFromGit(dir, '.claude/');
    expect(existsSync(join(dir, '.git'))).toBe(false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it('says there are no native modules when the build has none', async () => {
  expect(nativeModulesSection([])).toMatch(/no native modules/);
  const ws = makeProject();
  host = await createHost({ dir: ws.dir });
  writeFileSync(join(ws.dir, 'AGENTS.md'), 'old instructions');
  createChat({ host, backend: fakeBackend([]) });
  expect(readdirSync(join(ws.dir, '.claude', 'skills'))).toEqual(['frontend-design']);
  expect(readFileSync(join(ws.dir, 'AGENTS.md'), 'utf8')).toMatch(/no native modules/);
  expect(existsSync(join(ws.dir, '.git', 'info', 'exclude'))).toBe(true);
});

it('uses the folder the backend reads skills from', async () => {
  const ws = makeProject({ fingerprint: { runtime: 'studio-0.1' }, nativeManifest: { ...NATIVE_MODULES } });
  host = await createHost({ dir: ws.dir });
  createChat({ host, backend: { ...fakeBackend([]), files: { instructions: 'AGENTS.md', skills: '.opencode/skills' } } });
  expect(readdirSync(join(ws.dir, '.opencode', 'skills')).sort()).toEqual(['frontend-design', ...Object.keys(NATIVE_MODULES)].sort());
  expect(existsSync(join(ws.dir, '.claude'))).toBe(false);
  expect(readFileSync(join(ws.dir, '.git', 'info', 'exclude'), 'utf8')).toContain('\n.opencode/\n');
});

it('writes the instructions where the harness reads them, with its way of asking questions', async () => {
  const ws = makeProject();
  host = await createHost({ dir: ws.dir });
  const files = { instructions: 'CLAUDE.md', skills: '.claude/skills' };
  createChat({ host, backend: { ...fakeBackend([]), files, answer: async () => {}, dismiss: async () => {} } });
  const claude = readFileSync(join(ws.dir, 'CLAUDE.md'), 'utf8');
  expect(claude).toContain('use the question tool');
  expect(claude).not.toContain('{{');
  expect(execFileSync('git', ['status', '--porcelain'], { cwd: ws.dir, encoding: 'utf8' })).not.toContain('CLAUDE.md');

  createChat({ host, backend: fakeBackend([]) }); // no question tool
  const agents = readFileSync(join(ws.dir, 'AGENTS.md'), 'utf8');
  expect(agents).toContain('ask it as the last line of your reply');
  expect(agents).not.toContain('question tool');
});
