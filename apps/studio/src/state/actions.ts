// What the wrapper's UI can do: send a message, undo, go to a checkpoint, start fresh, and open
// or close the sheet.
import { Alert } from 'react-native';
import type { QuestionValue } from '@shapeshift/runtime';
import { t } from '../i18n';
import { getClient, unpairPhone } from './connection';
import { dismissToast, getState, nextId, pushItem, update, type Tab } from './store';

const connected = () => getState().link === 'connected';
const idle = () => connected() && !getState().progress;

// Hidden commands for power users, typed in the chat bar and handled on the phone (never sent to
// the agent as a message):
//   /reset    remove every plugin from the workspace on the computer (undo brings them back)
//   /unpair   forget the pairing and delete the app data on this phone (works offline)
const COMMANDS: Record<string, () => void> = { '/reset': resetWorkspace, '/unpair': unpair };
const commandOf = (text: string) => COMMANDS[text.trim().toLowerCase()];
export const isCommand = (text: string) => !!commandOf(text);

function resetWorkspace() {
  const client = getClient();
  if (!client || !connected()) {
    pushItem({ kind: 'notice', id: nextId('n'), tone: 'error', text: t('Not connected to your computer, so nothing was reset.'), at: Date.now() });
    return;
  }
  Alert.alert(t('Start from scratch?'), t('All plugins are removed from the app and the next message starts a new conversation. Undo brings them back.'), [
    { text: t('Cancel'), style: 'cancel' },
    { text: t('Reset'), style: 'destructive', onPress: () => client.reset() },
  ]);
}

function unpair() {
  Alert.alert(
    t('Unpair this phone?'),
    t('It forgets the pairing and deletes the app data on this phone. Your computer keeps the plugins and history; pair again to get them back.'),
    [
      { text: t('Cancel'), style: 'cancel' },
      {
        text: t('Unpair'),
        style: 'destructive',
        onPress: () => {
          unpairPhone().catch((e: unknown) => {
            console.warn('[shapeshift] unpair failed', e);
            pushItem({ kind: 'notice', id: nextId('n'), tone: 'error', text: t('Unpairing the phone failed: {{error}}', { error: String((e as Error)?.message ?? e) }), at: Date.now() });
          });
        },
      },
    ],
  );
}

export function sendMessage(text: string) {
  const command = commandOf(text);
  if (command) {
    command();
    return true;
  }
  const client = getClient();
  if (!client || !connected()) {
    pushItem({ kind: 'notice', id: nextId('n'), tone: 'error', text: t('Not connected to your computer, so the message wasn’t sent.'), at: Date.now() });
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

/** Stop the agent's running turn; the host ends it with a 'turn-end' that says it was stopped. */
export function stop() {
  const p = getState().progress;
  const client = getClient();
  if (!client || !connected() || !p || p.step === 'undoing' || p.step === 'stopping') return;
  client.stop();
  update({ progress: { ...p, step: 'stopping' } });
}

export function undo() {
  dismissToast();
  const client = getClient();
  if (!client || !idle()) return;
  update({ progress: { turn: null, step: 'undoing', startedAt: Date.now() } });
  client.undo();
}

// ---------- checkpoints ----------
// The host takes "undo" from the phone (an undo right after an undo is a redo), and tells the
// phone where that goes (undoId). Going anywhere else needs `rollback { to }` on the host (see
// the README). Starting fresh is the host's reset, the same as /reset in the chat.
export function canGoTo(id: string) {
  return idle() && id === getState().undoId;
}
export function goTo(id: string) {
  if (canGoTo(id)) undo();
}
export function canStartFresh() {
  return idle();
}
export function startFresh() {
  if (canStartFresh()) getClient()?.reset();
}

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
