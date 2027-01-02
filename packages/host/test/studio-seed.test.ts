// The Studio as a plugin of the project: a project gets plugins/@studio from the seed this package
// ships, with its hash in the plugin set, so a phone that connects draws with it. /reset keeps it;
// /studio-restore puts the seed's version back.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { createEngine } from '@shapeshift/engine';
import { STUDIO_PLUGIN } from '@shapeshift/protocol';
import { reactNative } from '@shapeshift/target-react-native';
import { NATIVE_MODULES } from '@shapeshift/target-react-native/native';
import { createHost, type Host } from '../src/host.ts';
import { readPluginSet } from '../src/plugin-set.ts';
import { prepareProject } from '../src/projects.ts';
import { STUDIO_SEED, copyStudioSeed, hasStudio } from '../src/studio-seed.ts';
import { makeProject, removeProjects } from './helpers.ts';

const REPO = resolve(__dirname, '..', '..', '..');
const fingerprint = { runtime: 'studio-0.2' };
const engine = createEngine({ target: reactNative });
const prepared = (dir: string) => prepareProject(dir, fingerprint, { ...NATIVE_MODULES }, () => {}, engine);

/** The hash of the floor the app ships: the Studio a phone draws with before it hears from a host. */
const floorHash = () =>
  /hash: '([0-9a-f]+)'/.exec(readFileSync(join(REPO, 'apps', 'studio', 'src', 'studio-floor.generated.ts'), 'utf8'))?.[1] ?? '';

let host: Host | undefined;
afterEach(async () => {
  await host?.close();
  host = undefined;
  removeProjects();
});

it('ships the Studio as one plugin of a project, compiled like any other', async () => {
  const dir = makeProject({ fingerprint }).dir;
  await prepared(dir);
  expect(readFileSync(join(dir, 'plugins', STUDIO_PLUGIN, 'index.tsx'), 'utf8')).toContain("name: '@studio'");
  // What it draws with is there too: the chrome is part of the same plugin.
  expect(existsSync(join(dir, 'plugins', STUDIO_PLUGIN, 'Chrome.tsx'))).toBe(true);
  // In the set, so a phone that connects keeps it (a set without it would unload the Studio).
  const hash = readPluginSet(dir)[STUDIO_PLUGIN];
  expect(hash).toMatch(/^[0-9a-f]+$/);
  expect(existsSync(join(dir, '.shapeshift', 'cache', `${hash}.js`))).toBe(true);
  // The seed unchanged is the Studio the phone already has: nothing to swap on the first connect.
  expect(hash).toBe(floorHash());
});

it('seeds a project that has no Studio yet, and leaves one that has', async () => {
  const dir = makeProject({ fingerprint }).dir;
  expect(copyStudioSeed(dir)).toBe(true);
  expect(hasStudio(dir)).toBe(true);
  writeFileSync(join(dir, 'plugins', STUDIO_PLUGIN, 'Chrome.tsx'), '// mine\n');
  expect(copyStudioSeed(dir)).toBe(false); // not again: the project's own Studio stays
  expect(readFileSync(join(dir, 'plugins', STUDIO_PLUGIN, 'Chrome.tsx'), 'utf8')).toBe('// mine\n');
  expect(readFileSync(join(STUDIO_SEED, STUDIO_PLUGIN, 'Chrome.tsx'), 'utf8')).not.toBe('// mine\n');
});

it('keeps the Studio through a reset: start from scratch still leaves an interface', async () => {
  const project = makeProject({ fingerprint });
  await prepared(project.dir);
  project.write('home', `export default { name: 'home', inject: ['ui'], apply() {} }`);
  host = await createHost({ dir: project.dir });
  host.reset();
  expect(existsSync(join(project.dir, 'plugins', 'home'))).toBe(false);
  expect(hasStudio(project.dir)).toBe(true);
  expect(readPluginSet(project.dir)[STUDIO_PLUGIN]).toMatch(/^[0-9a-f]+$/);
});

it('puts the seed back over a Studio that a change broke, as a checkpoint', async () => {
  const project = makeProject({ fingerprint });
  await prepared(project.dir);
  host = await createHost({ dir: project.dir });
  const seedChrome = readFileSync(join(STUDIO_SEED, STUDIO_PLUGIN, 'Chrome.tsx'), 'utf8');
  writeFileSync(join(project.dir, 'plugins', STUDIO_PLUGIN, 'Chrome.tsx'), 'export const broken = \n');
  const { commit } = await host.restoreStudio();
  expect(commit).toMatch(/^[0-9a-f]{40}$/);
  expect(readFileSync(join(project.dir, 'plugins', STUDIO_PLUGIN, 'Chrome.tsx'), 'utf8')).toBe(seedChrome);
  expect(readPluginSet(project.dir)[STUDIO_PLUGIN]).toBe(floorHash());
});
