// The checkpoint history rules: which turns make an entry in the phone's list, which entry the
// app is on, and where undo goes. Pure: the host feeds it from git (host.checkpoints()), so it can
// be tested on hand-made lists and shared with anything else that keeps checkpoints.
import { ROOT, type CheckpointInfo, type History } from '@shapeshift/protocol';

export interface Checkpoint {
  commit: string;
  subject: string;
  /** Commit time, ms. */
  at: number;
  turn?: string | undefined;
  session?: string | undefined;
  message?: string | undefined;
  'rollback-to'?: string | undefined;
  /** Set on a reset commit. */
  reset?: string | undefined;
  /** HEAD when the turn started (shared by its fix rounds). */
  base?: string | undefined;
  title?: string | undefined;
  summary?: string | undefined;
}

/** The checkpoint list for the phone, plus the commit undo restores. */
export interface HistoryResult extends Omit<History, 't'> {
  /** The commit `undo` rolls back to; null when there is nothing to undo. */
  undoCommit: string | null;
}

/**
 * The plugin set of a commit, as a string that is equal for equal sets (and for no commit: the
 * empty set before the first one).
 */
export type LockOf = (commit: string | undefined) => string;

/**
 * The checkpoint list, from the checkpoints oldest first. Walks them, tracking which entry the app
 * is on after each commit:
 * - a turn's commits (its fix rounds, grouped by Shapeshift-Base) make one entry, if together
 *   they changed the lock; a turn that only asked or answered something makes none
 * - a rollback puts the app where it was after the target commit; a reset on the empty app
 * - a new entry made while the app is on an older one marks the ones after it as skipped
 * Undo after a turn goes back to where that turn started; after a rollback or reset it undoes
 * that (redo).
 */
export function checkpointHistory(cps: readonly Checkpoint[], lockAt: LockOf): HistoryResult {
  const entries: CheckpointInfo[] = [];
  const pos = new Map<string, number>(); // commit -> entry index the app was on after it (-1 = empty app)
  const undoOf = new Map<string, string | null>(); // commit -> the commit undo restores
  let current = -1;
  let group: { key: string; start: string | undefined; startPos: number; entry: number | null } | null = null;
  cps.forEach((c, i) => {
    const prev = cps[i - 1]?.commit;
    if (c['rollback-to'] || c.reset) {
      current = c.reset ? -1 : (pos.get(c['rollback-to']!) ?? current);
      if (current >= 0) delete entries[current]!.skipped;
      undoOf.set(c.commit, prev ?? null);
      group = null;
    } else if (c.turn) {
      // Old checkpoints have no Base: consecutive commits of the same turn number are one turn.
      const key = c.base ?? (group && !group.key.startsWith('base:') && cps[i - 1]?.turn === c.turn ? group.key : 'turn:' + c.commit);
      const k = c.base ? 'base:' + key : key;
      if (group?.key !== k) group = { key: k, start: prev, startPos: current, entry: null };
      const changed = lockAt(c.commit) !== lockAt(group.start);
      if (changed) {
        if (group.entry === null) {
          for (let j = current + 1; j < entries.length; j++) entries[j]!.skipped = true;
          group.entry = entries.push({ id: c.commit, title: '', at: c.at }) - 1;
        }
        const title = c.title ?? c.subject.replace(/^turn [^:]*: /, '').replace(/ \(fix \d+\)$/, '');
        entries[group.entry] = { ...entries[group.entry]!, id: c.commit, title, at: c.at, ...(c.summary && { summary: c.summary }) };
        current = group.entry;
        undoOf.set(c.commit, group.start ?? null);
      } else {
        if (group.entry !== null && group.entry === entries.length - 1) {
          // A fix round undid the turn's change after all.
          entries.pop();
          group.entry = null;
          current = group.startPos;
        }
        undoOf.set(c.commit, prev ? (undoOf.get(prev) ?? null) : null);
      }
    } else {
      undoOf.set(c.commit, null); // init
    }
    pos.set(c.commit, current);
  });
  const idAt = (n: number | undefined) => (n === undefined || n < 0 ? ROOT : entries[n]!.id);
  const head = cps.at(-1)?.commit;
  const undoCommit = head ? (undoOf.get(head) ?? null) : null;
  return { checkpoints: entries, current: idAt(current), undo: undoCommit ? idAt(pos.get(undoCommit)) : null, undoCommit };
}
