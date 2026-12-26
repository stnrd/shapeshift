// Reading a project folder's checkpoints from git (checkpoints.ts), on hand-made repositories.
import { ROOT } from '@shapeshift/protocol';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { changedAt, readCheckpoints, readHistory } from '../src/checkpoints.ts';

let dir: string;
const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: dir, encoding: 'utf8' }).trim();
/** A commit with `lock` as plugins.lock.json (null: without the file); a turn when it has a number. */
function commit(lock: string | null, turn?: number) {
  if (lock === null) rmSync(join(dir, 'plugins.lock.json'), { force: true });
  else writeFileSync(join(dir, 'plugins.lock.json'), lock);
  git('add', '-A');
  git('commit', '-q', '--allow-empty', '-m', `turn ${turn}: x`, ...(turn ? ['-m', `Shapeshift-Turn: ${turn}`] : []));
  return git('rev-parse', 'HEAD');
}
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'shapeshift-checkpoints-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

it('takes a missing or unreadable plugin list for an empty one', () => {
  git('init', '-q');
  commit(null);
  commit('{}', 1); // still empty: no change
  commit('not JSON', 2);
  const added = commit('{"home":"aa"}', 3);
  commit(null, 4); // empty again
  expect(readHistory(dir).checkpoints.map((c) => c.id)).toEqual([added, git('rev-parse', 'HEAD')]);
});

it('reads the plugin list of a commit only once', () => {
  git('init', '-q');
  const first = commit('{}');
  const turn = commit('{"home":"aa"}', 1);
  const locks = new Map<string, string>();
  expect(readHistory(dir, locks).checkpoints).toHaveLength(1);
  expect([...locks.keys()]).toEqual([first, turn]);
  locks.set(turn, locks.get(first)!); // it believes what it remembers
  expect(readHistory(dir, locks).checkpoints).toHaveLength(0);
});

it('reads more than a megabyte, node’s limit for the output of a command', () => {
  git('init', '-q');
  commit('{}');
  const big = Object.fromEntries(Array.from({ length: 40_000 }, (_, i) => ['plugin-with-a-long-name-' + i, 'aaaaaaaaaaaaaaaa']));
  const id = commit(JSON.stringify(big), 1);
  expect(readHistory(dir)).toMatchObject({ current: id, undo: ROOT });
});

it('says when a project changed, and null for a folder without commits, also inside another repository', () => {
  git('init', '-q');
  commit('{}');
  expect(changedAt(dir)).toBe(readCheckpoints(dir)[0]!.at);
  const inner = join(dir, 'inner');
  mkdirSync(inner);
  expect(changedAt(inner)).toBeNull();
  execFileSync('git', ['init', '-q'], { cwd: inner });
  expect(changedAt(inner)).toBeNull();
});
