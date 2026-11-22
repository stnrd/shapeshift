// What the wrapper's UI can do: send a message (with images), undo, go to a checkpoint, start
// fresh, and open or close the sheet.
import { Alert, Linking } from 'react-native';
import { IMAGE_MAX_COUNT, type QuestionValue } from '@shapeshift/runtime';
import { t } from '../i18n';
import { pickImages, type PickSource } from '../platform/images';
import { getClient, unpairPhone } from './connection';
import { dismissToast, getState, nextId, pushItem, sentImages, update, type Tab } from './store';

const connected = () => getState().link === 'connected';
const idle = () => connected() && !getState().progress;

// Commands typed in the chat bar, never sent to the agent as a message. "/" lists them (commands()),
// the same ones as the computer's terminal menu:
//   /reset    remove every plugin from the workspace on the computer (undo brings them back)
//   ...       the computer's menu commands it lets the phone run (/workspace-list, -new, -open,
//             -rename); they run on the computer and what they print shows in the chat
//   /unpair   forget the pairing and delete the app data on this phone (works offline)
// /reset and /unpair are handled here (/reset asks first), the others are sent to the computer.

/** A command as "/" lists it: `/name args  label`. */
export interface CommandItem {
  name: string;
  label: string;
  args?: string;
}

const LOCAL = new Map<string, () => void>([
  ['reset', resetWorkspace],
  ['unpair', unpair],
]);

/** The commands, in the terminal menu's order: /reset, the computer's, then this phone's /unpair. */
export function commands(hostCommands: CommandItem[] = getState().hostCommands): CommandItem[] {
  return [
    { name: 'reset', label: t('reset workspace (remove all plugins, start from scratch)') },
    ...hostCommands.filter((c) => !LOCAL.has(c.name)),
    { name: 'unpair', label: t('forget the pairing and delete the app data on this phone') },
  ];
}

/** "/workspace-open 2" -> what runs it; null when the text isn't a command. */
function commandOf(text: string): (() => void) | null {
  const m = /^\/(\S+)\s*([\s\S]*)$/.exec(text.trim());
  if (!m) return null;
  const name = m[1]!.toLowerCase();
  const args = m[2]!.trim();
  const local = LOCAL.get(name);
  if (local) return args ? null : local;
  if (getState().hostCommands.some((c) => c.name === name)) return () => runOnComputer(name, args);
  return null;
}
export const isCommand = (text: string) => !!commandOf(text);

function runOnComputer(name: string, args: string) {
  const client = getClient();
  if (!client || !connected()) {
    pushItem({ kind: 'notice', id: nextId('n'), tone: 'error', text: t('Not connected to your computer, so /{{name}} didn’t run.', { name }), at: Date.now() });
    return;
  }
  client.command(name, args);
}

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
  const images = getState().attachments;
  // The host echoes only the ids; the chat shows the images from here. Set before sending: an echo
  // can arrive inside client.chat() (the demo host does), and it must find them.
  for (const { id, uri, width, height } of images) sentImages.set(id, { id, uri, width, height });
  if (images.length) client.chat(text, images.map(({ id, mime, base64 }) => ({ id, mime, data: base64 })));
  else client.chat(text);
  if (images.length) update({ attachments: [] });
  return true;
}

const errorNotice = (text: string) => pushItem({ kind: 'notice', id: nextId('n'), tone: 'error', text, at: Date.now() });

/** Pick images for the next message, from the photo library or the camera. */
export async function attachImages(source: PickSource) {
  const room = IMAGE_MAX_COUNT - getState().attachments.length;
  if (room <= 0) {
    errorNotice(t('You can add up to {{max}} images to a message.', { max: IMAGE_MAX_COUNT }));
    return;
  }
  const r = await pickImages(source, room);
  if ('problem' in r) {
    if (r.problem === 'permission') {
      Alert.alert(t('No access to the camera'), t('Allow Shapeshift Studio to use the camera in Settings.'), [
        { text: t('Cancel'), style: 'cancel' },
        { text: t('Open Settings'), onPress: () => void Linking.openSettings() },
      ]);
    } else if (r.problem === 'no-camera') errorNotice(t('This phone has no camera to take a photo with.'));
    else errorNotice(t('Adding the image failed: {{error}}', { error: r.message ?? '' }));
    return;
  }
  if (r.images.length) update({ attachments: [...getState().attachments, ...r.images].slice(0, IMAGE_MAX_COUNT) });
}

/** Take an image out of the next message. */
export function removeAttachment(id: string) {
  update({ attachments: getState().attachments.filter((a) => a.id !== id) });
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
