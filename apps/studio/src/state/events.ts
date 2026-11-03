// Turning what the host tells the Studio into wrapper state: chat items, progress, change cards,
// checkpoints and the notification.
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
      errors?: Record<string, string[]>;
      summary?: Summary;
      suggestions?: string[];
    }
  | { type: 'rolled-back'; to: string; commit?: string }
  | { type: 'error'; message: string };

const PHASE_STEP: Record<string, Step> = { working: 'changing', checking: 'checking', fixing: 'fixing', undoing: 'undoing' };

// The host replays its recent chat when the phone connects. Those events rebuild the chat and
// the checkpoints, but must not pop up a notification or close the sheet.
let connectedAt = 0;
export const markConnected = () => {
  connectedAt = Date.now();
};
const isReplay = () => Date.now() - connectedAt < 1500;

type Reply = Extract<Item, { kind: 'reply' }>;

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

    case 'text': {
      const i = state.items.findIndex((it) => it.kind === 'reply' && it.turn === ev.turn);
      if (i < 0) pushItem({ kind: 'reply', id: nextId('r'), turn: ev.turn, text: ev.delta, at: Date.now() });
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
        currentId: ev.to === ROOT_ID ? ROOT_ID : (target?.id ?? state.currentId),
        redoId: state.currentId,
      });
      pushItem({ kind: 'notice', id: nextId('n'), tone: 'info', text: `Went back to ${title}. Your data is kept.`, at: Date.now() });
      if (!isReplay()) showToast({ title: `Went back to ${title}`, detail: 'Your data is kept', undo: false });
      break;
    }

    case 'error':
      update({ progress: null });
      pushItem({ kind: 'notice', id: nextId('n'), tone: 'error', text: ev.message, at: Date.now() });
      break;
  }
}

function turnEnded(state: StudioState, ev: Extract<HostEvent, { type: 'turn-end' }>) {
  const replyIdx = state.items.findIndex((it) => it.kind === 'reply' && it.turn === ev.turn);
  const reply = replyIdx >= 0 ? (state.items[replyIdx] as Reply).text : '';
  const items = replyIdx >= 0 ? state.items.filter((_, i) => i !== replyIdx) : state.items.slice();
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
  } else if (ev.commit) {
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
