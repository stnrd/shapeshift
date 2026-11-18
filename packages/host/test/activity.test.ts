// The chat bridge's activity (activity.ts): one value for "what is running", so the flags it
// replaced can't disagree.
import { expect, it } from 'vitest';
import { IDLE, isBusy, patchTurn, startTurn, UNDOING } from '../src/activity.ts';

const question = { id: 'q1', title: 'Colour', fields: [], turn: 3 };

it('a new turn is neither stopping nor prompting and has no question', () => {
  expect(startTurn(3)).toEqual({ kind: 'turn', turn: 3, stopping: false, prompting: false, question: null });
});

it('a turn or an undo is busy; idle is not', () => {
  expect(isBusy(IDLE)).toBe(false);
  expect(isBusy(startTurn(1))).toBe(true);
  expect(isBusy(UNDOING)).toBe(true);
});

it('patches only a running turn', () => {
  const t = patchTurn(startTurn(3), { question, prompting: true });
  expect(t).toMatchObject({ kind: 'turn', turn: 3, prompting: true, question });
  expect(patchTurn(t, { stopping: true, question: null })).toMatchObject({ stopping: true, question: null, prompting: true });
  expect(patchTurn(IDLE, { stopping: true })).toBe(IDLE);
  expect(patchTurn(UNDOING, { question })).toBe(UNDOING);
});
