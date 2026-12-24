// The checkpoints of a project folder, read from its git log. Works on any project, also one the
// host isn't serving.
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { PluginSet } from '@shapeshift/protocol';
import { checkpointHistory, type Checkpoint, type HistoryResult } from './history.ts';
import { LOCK_FILE, pluginSetKey } from './plugin-set.ts';

const MAX_OUTPUT = 512 * 1024 * 1024; // node's own limit (1 MB) is a few thousand checkpoints

const TRAILERS = [
  'Shapeshift-Turn',
  'Shapeshift-Session',
  'Shapeshift-Message',
  'Shapeshift-Rollback-To',
  'Shapeshift-Reset',
  'Shapeshift-Base',
  'Shapeshift-Title',
  'Shapeshift-Summary',
] as const;
type TrailerKey = 'turn' | 'session' | 'message' | 'rollback-to' | 'reset' | 'base' | 'title' | 'summary';

/** Every commit, newest first. */
export function readCheckpoints(dir: string): Checkpoint[] {
  const fmt = ['%H', '%s', '%ct', ...TRAILERS.map((k) => `%(trailers:key=${k},valueonly,separator=%x2C)`)].join('%x1f') + '%x1e';
  return execFileSync('git', ['log', `--format=${fmt}`], { cwd: dir, encoding: 'utf8', maxBuffer: MAX_OUTPUT })
    .split('\x1e')
    .map((s) => s.trim())
    .filter(Boolean)
    .map((line) => {
      const [commit = '', subject = '', at = '0', ...t] = line.split('\x1f');
      const cp: Checkpoint = { commit, subject, at: Number(at) * 1000 };
      TRAILERS.forEach((k, i) => {
        const key = k.replace('Shapeshift-', '').toLowerCase() as TrailerKey;
        cp[key] = t[i]?.trim() || undefined;
      });
      return cp;
    });
}

/** The plugin set (as a pluginSetKey) of each commit, in one git call: one per commit takes 5 ms each. */
function readLocks(dir: string, commits: string[]): string[] {
  const out = execFileSync('git', ['cat-file', '--batch'], { cwd: dir, input: commits.map((c) => `${c}:${LOCK_FILE}\n`).join(''), maxBuffer: MAX_OUTPUT });
  let at = 0;
  return commits.map(() => {
    // "<object> blob <size>\n<content>\n", or "<name> missing\n"
    const eol = out.indexOf('\n', at);
    const size = out.toString('utf8', at, eol).match(/ blob (\d+)$/)?.[1];
    at = eol + 1;
    if (size === undefined) return pluginSetKey({});
    const content = out.toString('utf8', at, at + Number(size));
    at += Number(size) + 1;
    try {
      return pluginSetKey(JSON.parse(content) as PluginSet);
    } catch {
      return pluginSetKey({});
    }
  });
}

/**
 * The project's checkpoint list (rules in history.ts); empty when it was never opened. `locks` keeps
 * each commit's plugin set for the next time (commits don't change).
 */
export function readHistory(dir: string, locks = new Map<string, string>()): HistoryResult {
  if (!existsSync(join(dir, '.git'))) return checkpointHistory([], () => '');
  const cps = readCheckpoints(dir).reverse();
  const unread = cps.map((c) => c.commit).filter((c) => !locks.has(c));
  if (unread.length) readLocks(dir, unread).forEach((lock, i) => locks.set(unread[i]!, lock));
  const none = pluginSetKey({});
  return checkpointHistory(cps, (commit) => (commit && locks.get(commit)) || none);
}

/** When the project last changed (a turn, an undo, a reset), ms; null when it was never opened. */
export function changedAt(dir: string): number | null {
  if (!existsSync(join(dir, '.git'))) return null;
  try {
    return Number(execFileSync('git', ['log', '-1', '--format=%ct'], { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })) * 1000;
  } catch {
    return null; // no commits
  }
}
