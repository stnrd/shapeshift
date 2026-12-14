// plugins.sources.json: for each plugin in the set, the git tree its running version was compiled
// from. Export reads plugins from there, not from HEAD (docs/export.md §4.1).
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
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

  // Undo goes back to the sources of that checkpoint, with its lock.
  await host.rollback(first.commit);
  expect(sourceOf('home')).toBe(screen('one'));
  await host.close();
});
