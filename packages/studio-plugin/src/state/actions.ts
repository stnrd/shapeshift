// What the wrapper's UI can do: send a message (with images), undo, go to a checkpoint, start
// fresh, and open or close the sheet.
import { Alert, Linking } from 'react-native';
import { bindCommands, IMAGE_MAX_COUNT, matchCommands, parseCommand, type BoundCommand, type CommandName, type QuestionValue } from '@shapeshift/runtime';
import type { PickSource } from '@shapeshift/runtime';
import { t, tShared } from '../i18n';
import { getLink } from './link';
import { dismissToast, getState, nextId, pushItem, rememberSent, resetState, update, type Tab } from './store';

const connected = () => getState().link === 'connected';
const idle = () => connected() && !getState().progress;
const errorNotice = (text: string) => pushItem({ kind: 'notice', id: nextId('n'), tone: 'error', text, at: Date.now() });

// Commands typed in the chat bar, never sent to the agent as a message. The list is COMMANDS in
// @shapeshift/protocol, shared with the computer's terminal; the phone runs:
//   /reset    through its own message to the computer (asks first)
//   /unpair   here: forget the pairing and delete the app data on this phone (asks first; works offline)
//   the ones the computer offers (/project-list, -new, -open, -rename, -delete): they run there, and what
//             they print shows in the chat
// Typing "/" lists them above the input (commandSuggestions).

/** Runs a command; `args`: the rest of the line after the name. */
type PhoneRun = (args: string) => void;
export type ChatCommand = BoundCommand<PhoneRun>;

/** The commands this phone runs, in the list's order; `offered`: the names the computer runs for it. */
export function phoneCommands(offered: readonly string[] = getState().hostCommands): ChatCommand[] {
  const onComputer: Partial<Record<CommandName, PhoneRun>> = Object.fromEntries(offered.map((name) => [name, (args: string) => getLink().command(name, args)]));
  return bindCommands<PhoneRun>({
    ...onComputer,
    reset: () => getLink().reset(),
    unpair: () =>
      void (async () => {
        // Empty the store first: unpair ends by patching the link to a fresh, unpaired phone, and
        // those snapshots are what leave the chrome on Welcome. Resetting after them (as this did)
        // wiped `ready` and left the phone on the kernel's blank screen, with no event left to
        // correct it.
        resetState();
        await getLink().unpair();
      })().catch((e: unknown) => {
        console.warn('[shapeshift] unpair failed', e);
        errorNotice(t('Unpairing the phone failed: {{error}}', { error: String((e as Error)?.message ?? e) }));
      }),
  });
}

const commandOf = (text: string) => parseCommand(phoneCommands(), text, { slash: true });
export const isCommand = (text: string) => !!commandOf(text);

/**
 * The commands matching a "/" being typed ("/re" -> reset). Once the name is followed by a space,
 * only that one, as a reminder of what it takes. Empty when the text isn't a "/" command line.
 */
export function commandSuggestions(text: string, offered?: readonly string[]): ChatCommand[] {
  const m = /^\/(\S*)(\s?)/.exec(text);
  if (!m || text.includes('\n')) return [];
  const name = m[1]!.toLowerCase();
  const commands = phoneCommands(offered);
  return m[2] ? commands.filter((c) => c.name === name) : matchCommands(commands, name);
}

/** Run a command: one that acts on the computer needs the connection; ask first when it says to. */
function runCommand({ command, args }: { command: ChatCommand; args: string }) {
  if (command.on === 'computer' && !connected()) {
    errorNotice(t('Not connected to your computer, so /{{name}} didn’t run.', { name: command.name }));
    return;
  }
  const { confirm } = command;
  if (!confirm) return command.run(args);
  Alert.alert(tShared(confirm.question), tShared(confirm.detail), [
    { text: t('Cancel'), style: 'cancel' },
    { text: tShared(confirm.yes), style: 'destructive', onPress: () => command.run(args) },
  ]);
}

/**
 * Whether sending this text needs the user's consent first (App Store guideline 5.1.2): a message,
 * not a command, before they allowed messages to go to the AI agent. The chat asks (AiConsentDialog).
 */
export const needsAiConsent = (text: string) => !getState().aiConsent && !isCommand(text);

/** The user allowed their messages and images to go to the AI agent; asked once per pairing. */
export function allowAi() {
  getLink().consent(true);
  update({ aiConsent: true });
}

/** Send `text` from the chat when it is connected, asking for consent first (ChatView). */
export function queueMessage(text: string) {
  update({ outbox: text });
}

export const clearOutbox = () => update({ outbox: null });

export function sendMessage(text: string) {
  const command = commandOf(text);
  if (command) {
    runCommand(command);
    return true;
  }
  // The chat asks before calling this; never send a message without consent.
  if (!getState().aiConsent) return false;
  if (!connected()) {
    pushItem({ kind: 'notice', id: nextId('n'), tone: 'error', text: t('Not connected to your computer, so the message wasn’t sent.'), at: Date.now() });
    return false;
  }
  const images = getState().attachments;
  // The host echoes only the ids; the chat shows the images from here. Set before sending: an echo
  // can arrive inside getLink().chat() (the demo host does), and it must find them.
  for (const { id, uri, width, height } of images) rememberSent({ id, uri, width, height });
  if (images.length) getLink().chat(text, images.map(({ id, mime, base64 }) => ({ id, mime, data: base64 })));
  else getLink().chat(text);
  if (images.length) update({ attachments: [] });
  return true;
}

/** Pick images for the next message, from the photo library or the camera. */
export async function attachImages(source: PickSource) {
  const room = IMAGE_MAX_COUNT - getState().attachments.length;
  if (room <= 0) {
    errorNotice(t('You can add up to {{max}} images to a message.', { max: IMAGE_MAX_COUNT }));
    return;
  }
  const r = await getLink().pickImages(source, room);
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
  if (!connected()) return false;
  getLink().answer(questionId, answer);
  const items = getState().items.map((i) => (i.kind === 'question' && i.questionId === questionId && i.state === 'open' ? { ...i, state: 'sent' as const } : i));
  update({ items });
  return true;
}

/** Stop the agent's running turn; the host ends it with a 'turn-end' that says it was stopped. */
export function stop() {
  const p = getState().progress;
  if (!connected() || !p || p.step === 'undoing' || p.step === 'stopping') return;
  getLink().stop();
  update({ progress: { ...p, step: 'stopping' } });
}

export function undo() {
  dismissToast();
  if (!idle()) return;
  update({ progress: { turn: null, step: 'undoing', startedAt: Date.now() } });
  getLink().undo();
}

// ---------- checkpoints ----------
// The phone can go to any checkpoint of a host with the 'rollback' feature. An older host only takes
// "undo" (an undo right after an undo is a redo), and tells the phone where that goes (undoId).
// Starting fresh is the host's reset, the same as /reset in the chat.
const canRollback = () => getState().hostFeatures.includes('rollback');

export function canGoTo(id: string) {
  const s = getState();
  return idle() && (canRollback() ? id !== s.currentId : id === s.undoId);
}
export function goTo(id: string) {
  if (!canGoTo(id)) return;
  if (!canRollback()) return undo();
  dismissToast();
  update({ progress: { turn: null, step: 'undoing', startedAt: Date.now() } });
  getLink().rollback(id);
}
export function canStartFresh() {
  return idle();
}
export function startFresh() {
  if (canStartFresh()) getLink().reset();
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
