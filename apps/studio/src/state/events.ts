// Turning what the host tells the Studio into wrapper state: chat items, progress, change cards,
// checkpoints and the notification.
import type { History, QuestionField } from '@shapeshift/runtime';
import { t } from '../i18n';
import { getState, nextId, pushItem, sentImages, showToast, update, ROOT_ID, type Item, type SentImage, type StudioState, type Step } from './store';
import { summarize, type Summary } from './summary';

// The host's chat messages (spikes/runtime-proto/src/chat.js), plus optional fields the host can
// add later: a summary per change and suggestions (see the README).
export type HostEvent =
  /** images: the attached images, by the id the phone gave them. */
  | { type: 'user'; turn: number; text: string; images?: { id: string }[] }
  | { type: 'status'; turn?: number; phase: string; text?: string }
  | { type: 'text'; turn: number; delta: string }
  /** The agent called a tool; `path` is the file it works on, if any. */
  | { type: 'tool'; turn?: number; name?: string; path?: string }
  | {
      type: 'turn-end';
      turn: number;
      outcome?: string;
      error?: string;
      commit?: string;
      /** False when the turn changed no plugins (it only answered or asked something). */
      changed?: boolean;
      /** The user stopped the turn. */
      stopped?: boolean;
      errors?: Record<string, string[]>;
      summary?: Summary;
      suggestions?: string[];
    }
  /** current: the checkpoint the app is on now (ROOT_ID: empty), title: its title. */
  | { type: 'rolled-back'; to: string; commit?: string; current?: string; title?: string }
  | { type: 'error'; message: string }
  | { type: 'question'; turn?: number; id: string; title: string; fields: QuestionField[] }
  | { type: 'answered'; turn?: number; id: string; text?: string; cancelled?: boolean; images?: { id: string }[] };

// Only writing code and fixing an error are shown; the host's other phases (working, checking)
// keep whatever the loader shows. A tool that writes a file means the agent is writing code.
const PHASE_STEP: Record<string, Step> = { fixing: 'fixing', undoing: 'undoing', waiting: 'waiting', stopping: 'stopping' };
const WRITES = /write|edit|patch/i;
const pluginOf = (path: string | undefined) => path?.match(/(?:^|\/)plugins\/([^/]+)\//)?.[1];

// The host replays its recent chat when the phone connects. Those events rebuild the chat and
// the checkpoints, but must not pop up a notification or close the sheet.
let connectedAt = 0;
export const markConnected = () => {
  connectedAt = Date.now();
};
const isReplay = () => Date.now() - connectedAt < 1500;

type Reply = Extract<Item, { kind: 'reply' }>;
type QuestionItem = Extract<Item, { kind: 'question' }>;

const lastReplyOf = (items: Item[], turn: number) => {
  for (let i = items.length - 1; i >= 0; i--) if (items[i]!.kind === 'reply' && (items[i] as Reply).turn === turn) return i;
  return -1;
};

/** Questions the host is no longer waiting on (turn over, host restarted) can't be answered. */
export function closeQuestions(items = getState().items, only?: string) {
  if (!items.some((i) => i.kind === 'question' && i.state !== 'closed' && (!only || i.questionId === only))) return items;
  return items.map((i) => (i.kind === 'question' && i.state !== 'closed' && (!only || i.questionId === only) ? { ...i, state: 'closed' as const } : i));
}

/** A message's images as the chat shows them: from this phone's copies where it has them. */
function imagesOf(images: { id: string }[] | undefined): { images?: SentImage[] } {
  if (!Array.isArray(images) || !images.length) return {};
  return { images: images.map(({ id }) => sentImages.get(id) ?? { id }) };
}

/** The host's checkpoint list: on connect, after every change, undo and reset, and at boot from the cache. */
export function handleHistory(h: History) {
  update({ checkpoints: h.checkpoints, currentId: h.current, undoId: h.undo });
}

export function handleHostEvent(ev: HostEvent) {
  const state = getState();
  switch (ev.type) {
    case 'user':
      pushItem({ kind: 'user', id: nextId('u'), text: ev.text, ...imagesOf(ev.images), at: Date.now() });
      update({ progress: { turn: ev.turn, step: 'thinking', startedAt: Date.now() }, suggestions: [] });
      break;

    case 'status': {
      // A reset is done when it is announced: no turn follows, so don't show progress.
      if (ev.phase === 'reset') {
        update({ progress: null, items: closeQuestions() });
        pushItem({ kind: 'notice', id: nextId('n'), tone: 'info', text: t('Started from scratch: all plugins are removed. Undo brings them back.'), at: Date.now() });
        break;
      }
      // The computer switched to another workspace: a different app, with its own checkpoints and data.
      if (ev.phase === 'workspace') {
        update({ progress: null, items: closeQuestions() });
        pushItem({ kind: 'notice', id: nextId('n'), tone: 'info', text: t('Switched to the app “{{name}}”.', { name: ev.text ?? '' }), at: Date.now() });
        if (!isReplay()) showToast({ title: t('Switched to “{{name}}”', { name: ev.text ?? '' }), undo: false });
        break;
      }
      const p = state.progress;
      const turn = ev.turn ?? p?.turn ?? null;
      // Back from a question: carry on fixing or writing as before it, else still thinking.
      const carryOn: Step = p?.asked === 'fixing' ? 'fixing' : p?.plugins?.length ? 'writing' : 'thinking';
      const step = PHASE_STEP[ev.phase] ?? (p?.step === 'waiting' ? carryOn : (p?.step ?? 'thinking'));
      const asked = p?.step === 'waiting' ? p.asked : p?.step;
      update({ progress: { ...p, turn, step, ...(asked && { asked }), startedAt: p?.startedAt ?? Date.now() } });
      break;
    }

    case 'tool': {
      const p = state.progress;
      if (!p || p.step === 'undoing' || p.step === 'stopping' || !WRITES.test(ev.name ?? '')) break;
      const plugin = pluginOf(ev.path);
      const plugins = plugin && !p.plugins?.includes(plugin) ? [...(p.plugins ?? []), plugin] : p.plugins;
      update({ progress: { ...p, step: p.step === 'fixing' ? 'fixing' : 'writing', ...(plugins && { plugins }) } });
      break;
    }

    case 'question': {
      const item: QuestionItem = {
        kind: 'question',
        id: nextId('q'),
        questionId: ev.id,
        turn: ev.turn ?? null,
        title: ev.title,
        fields: ev.fields ?? [],
        state: 'open',
        at: Date.now(),
      };
      pushItem(item);
      if (!isReplay() && !state.sheet.open) {
        const ask = item.fields[0]?.description ?? item.fields[0]?.title;
        showToast({ title: t('A question for you'), ...(ask ? { detail: ask } : {}), undo: false });
      }
      break;
    }

    case 'answered': {
      const items = closeQuestions(state.items, ev.id);
      if (ev.text || ev.images?.length) items.push({ kind: 'user', id: nextId('u'), text: ev.text ?? '', ...imagesOf(ev.images), at: Date.now() });
      update({ items });
      break;
    }

    case 'text': {
      // After a question and its answer the reply carries on in a new bubble, below them.
      const i = lastReplyOf(state.items, ev.turn);
      if (i < 0 || state.items.slice(i + 1).some((it) => it.kind === 'question' || it.kind === 'user')) pushItem({ kind: 'reply', id: nextId('r'), turn: ev.turn, text: ev.delta, at: Date.now() });
      else {
        const items = state.items.slice();
        const it = items[i] as Reply;
        items[i] = { ...it, text: it.text + ev.delta };
        update({ items });
      }
      break;
    }

    case 'turn-end':
      turnEnded(state, ev);
      break;

    case 'rolled-back': {
      const title = ev.current === ROOT_ID ? t('an empty app') : ev.title ? t('“{{title}}”', { title: ev.title }) : t('the previous version');
      // Which checkpoint the app is on now comes with the host's history message.
      update({ progress: null, items: closeQuestions() });
      pushItem({ kind: 'notice', id: nextId('n'), tone: 'info', text: t('Went back to {{title}}. Your data is kept.', { title }), at: Date.now() });
      if (!isReplay()) showToast({ title: t('Went back to {{title}}', { title }), detail: t('Your data is kept'), undo: false });
      break;
    }

    case 'error':
      // An error mid-turn (e.g. a stale answer) doesn't end the turn: keep waiting on its question.
      if (state.progress?.step !== 'waiting') update({ progress: null });
      pushItem({ kind: 'notice', id: nextId('n'), tone: 'error', text: ev.message, at: Date.now() });
      break;
  }
}

function turnEnded(state: StudioState, ev: Extract<HostEvent, { type: 'turn-end' }>) {
  const replyIdx = lastReplyOf(state.items, ev.turn);
  const reply = replyIdx >= 0 ? (state.items[replyIdx] as Reply).text : '';
  const items = closeQuestions(replyIdx >= 0 ? state.items.filter((_, i) => i !== replyIdx) : state.items.slice());
  const failed = Object.keys(ev.errors ?? {});
  const userText = [...items].reverse().find((i) => i.kind === 'user')?.text;
  const retry = userText ? { retry: userText } : {};
  const patch: Partial<StudioState> = { items, progress: null, suggestions: ev.suggestions ?? [] };
  const at = Date.now();

  if (ev.stopped) {
    // What the agent said so far stays; what it changed so far is kept, and undo takes it back.
    if (reply) items.push({ kind: 'reply', id: nextId('r'), turn: ev.turn, text: reply, at });
    const kept = !!ev.commit && ev.changed !== false && !failed.length;
    items.push({
      kind: 'notice',
      id: nextId('n'),
      tone: 'info',
      text: kept ? t('Stopped. What I changed so far is kept; undo takes it back.') : t('Stopped. Your app is unchanged.'),
      at,
    });
    update(patch);
    if (kept && !isReplay()) showToast({ title: t('Stopped'), detail: t('What I changed so far is kept'), undo: true });
  } else if (ev.outcome && ev.outcome !== 'succeeded') {
    items.push({ kind: 'notice', id: nextId('n'), tone: 'error', text: t('I couldn’t finish that, so your app is unchanged.'), ...retry, at });
    update(patch);
  } else if (failed.length) {
    items.push({
      kind: 'notice',
      id: nextId('n'),
      tone: 'kept',
      text: t('That change didn’t work, so I kept your app as it was. Want me to try a simpler version?'),
      ...retry,
      at,
    });
    update(patch);
  } else if (ev.commit && ev.changed !== false) {
    const summary = ev.summary ?? summarize(reply);
    // The checkpoint itself arrives in the host's history message.
    items.push({ kind: 'change', id: nextId('c'), checkpointId: ev.commit, title: summary.title, details: summary.details, at });
    update(patch);
    if (!isReplay()) {
      // The "my app changed" moment: close the window so the change is visible.
      update({ sheet: { ...getState().sheet, open: false } });
      showToast({ title: summary.title, ...(summary.details[0] ? { detail: summary.details[0] } : {}), undo: true });
    }
  } else {
    // A plain answer without a change (a question, an explanation).
    if (reply) items.push({ kind: 'reply', id: nextId('r'), turn: ev.turn, text: reply, at });
    update(patch);
  }
}
