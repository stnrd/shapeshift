// What the chat bridge is doing: nothing, an agent turn or an undo. One value instead of separate
// flags, so "is a turn running", "can it be stopped" and "which question is open" can't disagree.
// chat.ts holds the current value; the host's `busy` follows it.
import type { Question } from '@shapeshift/protocol';

/** The agent's question a turn waits on. */
export type OpenQuestion = Question & { turn: number };

export interface TurnActivity {
  kind: 'turn';
  turn: number;
  /** The user stopped the turn; it ends shortly, and no fix rounds follow. */
  stopping: boolean;
  /** The backend's prompt has started (sent an event), so it can be interrupted. */
  prompting: boolean;
  question: OpenQuestion | null;
}

export type Activity = { kind: 'idle' } | TurnActivity | { kind: 'undoing' };

export const IDLE: Activity = { kind: 'idle' };
export const UNDOING: Activity = { kind: 'undoing' };

export const startTurn = (turn: number): TurnActivity => ({ kind: 'turn', turn, stopping: false, prompting: false, question: null });

/** A turn or an undo runs: a new message, undo, reset or workspace switch has to wait. */
export const isBusy = (a: Activity) => a.kind !== 'idle';

/** The running turn with `patch` applied; anything else is returned as it is. */
export const patchTurn = (a: Activity, patch: Partial<Omit<TurnActivity, 'kind' | 'turn'>>): Activity =>
  a.kind === 'turn' ? { ...a, ...patch } : a;
