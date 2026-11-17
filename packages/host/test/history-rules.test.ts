// The checkpoint history rules (history.ts) on hand-made checkpoint lists, without git. The same
// rules through a real host and phone are in history.test.ts.
import { ROOT } from '@shapeshift/protocol';
import { expect, it } from 'vitest';
import { checkpointHistory, type Checkpoint } from '../src/history.ts';

// A commit and the plugin set it leaves; `lock` is any string naming the set.
type C = Partial<Checkpoint> & { commit: string; lock: string };
const run = (...cs: C[]) => {
  const locks = new Map(cs.map((c) => [c.commit, c.lock]));
  const cps = cs.map(({ lock: _, ...c }, i) => ({ subject: c.commit, at: i, ...c }));
  return checkpointHistory(cps, (commit) => (commit ? locks.get(commit)! : 'empty'));
};
const init: C = { commit: 'init', lock: 'empty' };
const titles = (h: ReturnType<typeof run>) => h.checkpoints.map((c) => (c.skipped ? `(${c.title})` : c.title));

it('nothing but the first commit: the empty app, nothing to undo', () => {
  expect(run(init)).toEqual({ checkpoints: [], current: ROOT, undo: null, undoCommit: null });
});

it('a turn that changes the plugins is one entry; undo goes back to where it started', () => {
  const h = run(init, { commit: 'a', turn: '1', base: 'init', title: 'Red', lock: 'red' });
  expect(h).toMatchObject({ checkpoints: [{ id: 'a', title: 'Red' }], current: 'a', undo: ROOT, undoCommit: 'init' });
});

it('a turn that changes nothing makes no entry, and undo still undoes the change before it', () => {
  const h = run(init, { commit: 'a', turn: '1', base: 'init', title: 'Red', lock: 'red' }, { commit: 'b', turn: '2', base: 'a', lock: 'red' });
  expect(titles(h)).toEqual(['Red']);
  expect(h).toMatchObject({ current: 'a', undoCommit: 'init' });
});

it('fix rounds share the turn: one entry, named by the last round, and undo skips them all', () => {
  const h = run(
    init,
    { commit: 'a', turn: '1', base: 'init', title: 'Draft', lock: 'broken' },
    { commit: 'b', turn: '1', base: 'init', title: 'Todo list', lock: 'todo' },
  );
  expect(h).toMatchObject({ checkpoints: [{ id: 'b', title: 'Todo list' }], current: 'b', undoCommit: 'init' });
});

it('a fix round that goes back to the start removes the entry', () => {
  const h = run(init, { commit: 'a', turn: '1', base: 'init', lock: 'broken' }, { commit: 'b', turn: '1', base: 'init', lock: 'empty' });
  expect(h).toMatchObject({ checkpoints: [], current: ROOT });
});

it('without Base (older checkpoints), consecutive commits of one turn number are one turn', () => {
  const h = run(init, { commit: 'a', turn: '1', subject: 'turn 1: red', lock: 'red' }, { commit: 'b', turn: '1', subject: 'turn 1: red (fix 1)', lock: 'red2' });
  expect(h).toMatchObject({ checkpoints: [{ id: 'b', title: 'red' }], undoCommit: 'init' });
});

it('a rollback puts the app on the target; undo right after it is redo', () => {
  const h = run(
    init,
    { commit: 'a', turn: '1', base: 'init', title: 'Red', lock: 'red' },
    { commit: 'b', turn: '2', base: 'a', title: 'Blue', lock: 'blue' },
    { commit: 'r', 'rollback-to': 'a', lock: 'red' },
  );
  expect(h).toMatchObject({ current: 'a', undo: 'b', undoCommit: 'b' });
});

it('a new change made on an older entry marks the entries after it as skipped', () => {
  const h = run(
    init,
    { commit: 'a', turn: '1', base: 'init', title: 'Red', lock: 'red' },
    { commit: 'b', turn: '2', base: 'a', title: 'Blue', lock: 'blue' },
    { commit: 'r', 'rollback-to': 'a', lock: 'red' },
    { commit: 'c', turn: '3', base: 'r', title: 'Green', lock: 'green' },
  );
  expect(titles(h)).toEqual(['Red', '(Blue)', 'Green']);
  expect(h).toMatchObject({ current: 'c', undoCommit: 'r' });
});

it('a reset puts the app on the empty app; undo brings the change back', () => {
  const h = run(init, { commit: 'a', turn: '1', base: 'init', title: 'Red', lock: 'red' }, { commit: 'x', reset: 'true', lock: 'empty' });
  expect(h).toMatchObject({ current: ROOT, undo: 'a', undoCommit: 'a' });
});
