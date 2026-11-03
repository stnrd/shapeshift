// What the wrapper's UI can do: send a message, undo, go to a checkpoint, start fresh, and open
// or close the sheet.
import type { QuestionValue } from '@shapeshift/runtime';
import { getClient } from './connection';
import { dismissToast, getState, nextId, pushItem, update, type Tab } from './store';

const connected = () => getState().link === 'connected';
const idle = () => connected() && !getState().progress;

export function sendMessage(text: string) {
  const client = getClient();
  if (!client || !connected()) {
    pushItem({ kind: 'notice', id: nextId('n'), tone: 'error', text: 'Not connected to your computer, so the message wasn’t sent.', at: Date.now() });
    return false;
  }
  client.chat(text);
  return true;
}

/** Answer the agent's open question; the host replies with an 'answered' chat event. */
export function answerQuestion(questionId: string, answer: Record<string, QuestionValue>) {
  const client = getClient();
  if (!client || !connected()) return false;
  client.answer(questionId, answer);
  const items = getState().items.map((i) => (i.kind === 'question' && i.questionId === questionId && i.state === 'open' ? { ...i, state: 'sent' as const } : i));
  update({ items });
  return true;
}

export function undo() {
  dismissToast();
  const client = getClient();
  if (!client || !idle()) return;
  update({ progress: { turn: null, step: 'undoing', startedAt: Date.now() } });
  client.undo();
}

// ---------- checkpoints ----------
// The host only takes "undo" from the phone (an undo right after an undo is a redo), and tells the
// phone where that goes (undoId). Going anywhere else, and starting fresh, need `rollback { to }`
// on the host (see the README).
export function canGoTo(id: string) {
  return idle() && id === getState().undoId;
}
export function goTo(id: string) {
  if (canGoTo(id)) undo();
}
export function canStartFresh() {
  return false;
}
export function startFresh() {}

// ---------- sheet and screens ----------
export function openSheet(tab: Tab = getState().sheet.tab) {
  dismissToast();
  update({ sheet: { open: true, tab } });
}
export function closeSheet() {
  update({ sheet: { ...getState().sheet, open: false } });
}
export function setTab(tab: Tab) {
  update({ sheet: { ...getState().sheet, tab } });
}
export function setAppEmpty(appEmpty: boolean) {
  if (getState().appEmpty !== appEmpty) update({ appEmpty });
}
export function showPairing(pairing: boolean) {
  update({ pairing });
}
