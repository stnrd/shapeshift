// Turning what the host tells the Studio into wrapper state: chat items, progress, change cards,
// checkpoints and the notification.
import type { QuestionField } from '@shapeshift/runtime';
import { getState, nextId, pushItem, showToast, update, ROOT_ID, type Item, type StudioState, type Step } from './store';
import { summarize, type Summary } from './summary';

// The host's chat messages (spikes/runtime-proto/src/chat.js), plus optional fields the host can
// add later: a summary per change and suggestions (see the README).
export type HostEvent =
  | { type: 'user'; turn: number; text: string }
  | { type: 'status'; turn?: number; phase: string }
  | { type: 'text'; turn: number; delta: string }
  | {
      type: 'turn-end';
      turn: number;
      outcome?: string;
      error?: string;
      commit?: string;
      /** False when the turn changed no plugins (it only answered or asked something). */
      changed?: boolean;
      errors?: Record<string, string[]>;
      summary?: Summary;
      suggestions?: string[];
    }
  | { type: 'rolled-back'; to: string; commit?: string }
  | { type: 'error'; message: string }
  | { type: 'question'; turn?: number; id: string; title: string; fields: QuestionField[] }
  | { type: 'answered'; turn?: number; id: string; text?: string; cancelled?: boolean };

const PHASE_STEP: Record<string, Step> = { working: 'changing', checking: 'checking', fixing: 'fixing', undoing: 'undoing', waiting: 'waiting' };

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

export function handleHostEvent(ev: HostEvent) {
  const state = getState();
  switch (ev.type) {
    case 'user':
      pushItem({ kind: 'user', id: nextId('u'), text: ev.text, at: Date.now() });
      update({ progress: { turn: ev.turn, step: 'reading', startedAt: Date.now() }, suggestions: [] });
      break;

    case 'status': {
      const step = PHASE_STEP[ev.phase] ?? 'changing';
      const turn = ev.turn ?? state.progress?.turn ?? null;
      // "working" starts with reading the request; it becomes "changing" once the reply streams.
      const replying = state.items.some((i) => i.kind === 'reply' && i.turn === turn);
      update({
        progress: { turn, step: step === 'changing' && !replying ? 'reading' : step, startedAt: state.progress?.startedAt ?? Date.now() },
      });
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
        showToast({ title: 'A question for you', ...(ask ? { detail: ask } : {}), undo: false });
      }
      break;
    }

    case 'answered': {
      const items = closeQuestions(state.items, ev.id);
      if (ev.text) items.push({ kind: 'user', id: nextId('u'), text: ev.text, at: Date.now() });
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
      const progress = getState().progress;
      if (progress?.step === 'reading') update({ progress: { ...progress, step: 'changing' } });
      break;
    }

    case 'turn-end':
      turnEnded(state, ev);
      break;

    case 'rolled-back': {
      const target = ev.to === ROOT_ID ? null : state.checkpoints.find((c) => ev.to.startsWith(c.id) || c.id.startsWith(ev.to));
      const title = ev.to === ROOT_ID ? 'an empty app' : target ? `“${target.title}”` : 'the previous version';
      update({
        progress: null,
        items: closeQuestions(),
        currentId: ev.to === ROOT_ID ? ROOT_ID : (target?.id ?? state.currentId),
        redoId: state.currentId,
      });
      pushItem({ kind: 'notice', id: nextId('n'), tone: 'info', text: `Went back to ${title}. Your data is kept.`, at: Date.now() });
      if (!isReplay()) showToast({ title: `Went back to ${title}`, detail: 'Your data is kept', undo: false });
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

  if (ev.outcome && ev.outcome !== 'succeeded') {
    items.push({ kind: 'notice', id: nextId('n'), tone: 'error', text: 'I couldn’t finish that, so your app is unchanged.', ...retry, at });
    update(patch);
  } else if (failed.length) {
    items.push({
      kind: 'notice',
      id: nextId('n'),
      tone: 'kept',
      text: 'That change didn’t work, so I kept your app as it was. Want me to try a simpler version?',
      ...retry,
      at,
    });
    update(patch);
  } else if (ev.commit && ev.changed !== false) {
    const summary = ev.summary ?? summarize(reply);
    // Checkpoints ahead of the current one were skipped over by this new change.
    const cur = state.checkpoints.findIndex((c) => c.id === state.currentId);
    const checkpoints = state.checkpoints.map((c, i) => (state.currentId && i > cur ? { ...c, skipped: true } : c));
    checkpoints.push({ id: ev.commit, title: summary.title, summary: summary.details[0] ?? '', at });
    items.push({ kind: 'change', id: nextId('c'), checkpointId: ev.commit, title: summary.title, details: summary.details, at });
    update({ ...patch, checkpoints, currentId: ev.commit, redoId: null });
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
