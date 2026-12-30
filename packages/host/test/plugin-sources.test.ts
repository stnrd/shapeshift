// plugins.sources.json: for each plugin in the set, the git tree its running version was compiled
// from. Export reads plugins from there, not from HEAD.
import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, expect, it } from 'vitest';
import { createHost } from '../src/host.ts';
import { SOURCES_FILE } from '../src/plugin-set.ts';
import { makeProject, removeProjects } from './helpers.ts';

afterAll(() => removeProjects());

const screen = (title: string) => `import { Text } from 'react-native'
import type { Context } from 'cordis'
export default { name: 'home', inject: ['ui'], apply(ctx: Context) { ctx.ui.screen('home', () => <Text>${title}</Text>) } }
`;

it('records the tree each version came from, and keeps it for a held-back plugin', async () => {
  const p = makeProject();
  const host = await createHost({ dir: p.dir });
  const git = (...args: string[]) => execFileSync('git', args, { cwd: p.dir, encoding: 'utf8' });
  const sources = () => JSON.parse(readFileSync(join(p.dir, SOURCES_FILE), 'utf8')) as Record<string, string>;
  const sourceOf = (name: string) => git('show', `${sources()[name]}:index.tsx`);

  p.write('home', screen('one'));
  const first = await host.checkpoint({ turn: 1, prompt: 'one' });
  expect(sourceOf('home')).toBe(screen('one'));
  expect(git('show', `${first.commit}:${SOURCES_FILE}`)).toContain(sources().home);

  // The pre-check holds version two back: the lock and the source stay at version one.
  p.write('home', screen('two'));
  const held = await host.checkpoint({ turn: 2, prompt: 'two', hold: { home: ['broken'] } });
  expect(held.lock.home).toBe(first.lock.home);
  expect(git('show', 'HEAD:plugins/home/index.tsx')).toBe(screen('two'));
  expect(sourceOf('home')).toBe(screen('one'));

  // Fixed: both move on.
  p.write('home', screen('three'));
  await host.checkpoint({ turn: 3, prompt: 'three' });
  expect(sourceOf('home')).toBe(screen('three'));

  // A removed plugin leaves both, and a reset empties them.
  p.write('todo', screen('todo').replace("name: 'home'", "name: 'todo'"));
  await host.checkpoint({ turn: 4, prompt: 'todo' });
  expect(Object.keys(sources()).sort()).toEqual(['home', 'todo']);
  execFileSync('rm', ['-r', join(p.dir, 'plugins', 'todo')]);
  await host.checkpoint({ turn: 5, prompt: 'no todo' });
  expect(Object.keys(sources())).toEqual(['home']);
  host.reset();
  expect(sources()).toEqual({});
  // Starting from scratch empties the app, not the Studio: the chrome comes back to be edited.
  expect(readFileSync(join(p.dir, 'plugins', 'studio', 'index.tsx'), 'utf8')).toContain('chrome');

  // Undo goes back to the sources of that checkpoint, with its lock.
  await host.rollback(first.commit);
  expect(sourceOf('home')).toBe(screen('one'));
  await host.close();
});

it('checkpoints a plugin whose folder git ignores', async () => {
  const p = makeProject();
  const host = await createHost({ dir: p.dir });
  const git = (...args: string[]) => execFileSync('git', args, { cwd: p.dir, encoding: 'utf8' });
  appendFileSync(join(p.dir, '.git', 'info', 'exclude'), 'build/\n*.log\n'); // like a global gitignore
  p.write('home', screen('home'));
  p.write('build', screen('build').replace("name: 'home'", "name: 'build'"));
  writeFileSync(join(p.dir, 'plugins', 'build', 'debug.log'), 'x');
  const r = await host.checkpoint({ turn: 1, prompt: 'one' });
  expect(r.errors).toEqual({});
  expect(Object.keys(r.lock).sort()).toEqual(['build', 'home']);
  expect(git('ls-tree', '-r', '--name-only', 'HEAD', 'plugins/').trim().split('\n')).toEqual(['plugins/build/index.tsx', 'plugins/home/index.tsx']);
  const sources = JSON.parse(readFileSync(join(p.dir, SOURCES_FILE), 'utf8')) as Record<string, string>;
  expect(git('show', `${sources.build}:index.tsx`)).toContain("name: 'build'");
  await host.close();
});

it("keeps the exported app's identity when a turn is undone", async () => {
  const p = makeProject();
  const host = await createHost({ dir: p.dir });
  p.write('home', screen('one'));
  const first = await host.checkpoint({ turn: 1, prompt: 'one' });
  p.write('home', screen('two'));
  await host.checkpoint({ turn: 2, prompt: 'two' });
  const file = join(p.dir, 'shapeshift.json');
  const config = JSON.parse(readFileSync(file, 'utf8')) as object;
  const app = { bundleId: 'com.example.lift', build: 7 };
  writeFileSync(file, JSON.stringify({ ...config, app }));
  const { commit } = await host.rollback(first.commit);
  expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ ...config, app });
  expect(execFileSync('git', ['show', `${commit}:shapeshift.json`], { cwd: p.dir, encoding: 'utf8' })).toContain('com.example.lift');
  expect(readFileSync(join(p.dir, 'plugins', 'home', 'index.tsx'), 'utf8')).toBe(screen('one'));
  await host.close();
});

it('treats a plugin named "constructor" like any other', async () => {
  const p = makeProject();
  const host = await createHost({ dir: p.dir });
  p.write('constructor', screen('one').replace("name: 'home'", "name: 'constructor'"));
  const { lock, errors } = await host.checkpoint({ turn: 1, prompt: 'one' });
  expect(errors).toEqual({});
  expect(Object.keys(lock)).toEqual(['constructor']);
  execFileSync('rm', ['-r', join(p.dir, 'plugins', 'constructor')]);
  expect((await host.checkpoint({ turn: 2, prompt: 'gone' })).lock).toEqual({});
  await host.close();
});
