// The Studio's state: what the chrome shows (chat, progress, checkpoints, the notification, the
// sheet) and the link as the last 'host/state' told it. One small store; React reads it with
// useStudio().
//
// It lives in the shell's store (ctx.ui.store), not in this module: editing the Studio re-runs this
// file, and the chat must survive that (bindStore runs in apply(), before anything renders).
import { useSyncExternalStore } from 'react';
import type { Context } from 'cordis';
import { ROOT, type CheckpointInfo, type HostState, type QuestionField } from '@shapeshift/runtime';

/**
 * 'thinking': the agent hasn't written code yet. 'writing': it edits plugins. 'fixing': a check or
 * the phone found an error and the agent fixes it. 'waiting': the agent asked a question and waits
 * for the answer (the input is open). 'stopping': the user stopped the turn; it ends shortly.
 */
export type Step = 'thinking' | 'writing' | 'fixing' | 'undoing' | 'waiting' | 'stopping';
export interface Progress {
  turn: number | null;
  step: Step;
  startedAt: number;
  /** The plugins the agent wrote to in this turn, in order. */
  plugins?: string[];
  /** The step before the last question: where 'waiting' carries on after the answer. */
  asked?: Step;
}

/** A change the user can go back to. The list comes from the host (its git history). */
export type Checkpoint = CheckpointInfo;
/** The empty app, before the first checkpoint. */
export const ROOT_ID = ROOT;

/** An image picked for the next message: shown in the input, sent with the message. */
export interface PickedImage {
  /** Sent to the host, which echoes it in the 'user' chat event. */
  id: string;
  uri: string;
  mime: string;
  base64: string;
  width: number;
  height: number;
}

/** An image in a sent message. `uri` is missing when it was sent from another phone (or before a restart). */
export interface SentImage {
  id: string;
  uri?: string;
  width?: number;
  height?: number;
}

export type Item =
  | { kind: 'user'; id: string; text: string; images?: SentImage[]; at: number }
  | { kind: 'reply'; id: string; turn: number; text: string; at: number }
  | { kind: 'change'; id: string; checkpointId: string; title: string; details: string[]; at: number }
  | { kind: 'notice'; id: string; tone: 'kept' | 'error' | 'info'; text: string; retry?: string; at: number }
  /** What a /command run on the computer printed, as the terminal shows it. */
  | { kind: 'output'; id: string; command: string; text: string; at: number }
  /** The agent's question. 'sent': answered here, waiting for the host; 'closed': answered or gone. */
  | {
      kind: 'question';
      id: string;
      questionId: string;
      turn: number | null;
      title: string;
      fields: QuestionField[];
      state: 'open' | 'sent' | 'closed';
      at: number;
    };

export interface Toast {
  id: number;
  title: string;
  detail?: string;
  undo: boolean;
  tone?: 'error'; // red, stays until dismissed or the problem is gone
}

export type Tab = 'chat' | 'checkpoints';

export interface StudioState {
  ready: boolean;
  paired: boolean;
  url: string | null;
  link: HostState['status'];
  everConnected: boolean;
  rejected: HostState['rejected'];
  /** The address pairing is trying, until it connects or is refused. */
  pairingTo: string | null;
  /** The user allowed their messages to go to the AI agent (asked once, before the first message). */
  aiConsent: boolean;
  /** The names of the commands the computer runs for this phone (from the host's welcome). */
  hostCommands: string[];
  /** What the computer can do that older hosts can't (HOST_FEATURES, from the host's welcome). */
  hostFeatures: string[];
  progress: Progress | null;
  items: Item[];
  // From the host's history (kept on the device, so it also shows offline):
  checkpoints: Checkpoint[]; // oldest first; the empty app (ROOT_ID) is implied before them
  currentId: string | null; // which checkpoint the app is on now (ROOT_ID: the empty app)
  undoId: string | null; // where undo goes (a checkpoint or ROOT_ID); null: nothing to undo
  suggestions: string[];
  /** Images picked for the next message. */
  attachments: PickedImage[];
  toast: Toast | null;
  sheet: { open: boolean; tab: Tab };
  pairing: boolean; // the user asked to pair again from the chat
  /**
   * A message the app wrote for the user (a starter, the demo's opening), waiting to be sent from
   * the chat once it is connected: through the chat's send, so it asks for consent like a typed one.
   */
  outbox: string | null;
}

const initial: StudioState = {
  ready: false,
  paired: false,
  url: null,
  link: 'idle',
  everConnected: false,
  rejected: null,
  pairingTo: null,
  aiConsent: false,
  hostCommands: [],
  hostFeatures: [],
  progress: null,
  items: [],
  checkpoints: [],
  currentId: null,
  undoId: null,
  suggestions: [],
  attachments: [],
  toast: null,
  sheet: { open: false, tab: 'chat' },
  pairing: false,
  outbox: null,
};

/** The little of ctx.ui.store this module uses (see the plugin API). */
interface Store<T> {
  get(): T;
  set(value: T | ((prev: T) => T)): void;
  subscribe(fn: () => void): () => void;
}

/** Before apply() bound the shell's store: the same shape, in this module (a test, a lone render). */
function ownStore<T>(value: T): Store<T> {
  const subs = new Set<() => void>();
  return {
    get: () => value,
    set(next) {
      value = typeof next === 'function' ? (next as (prev: T) => T)(value) : next;
      for (const s of [...subs]) s();
    },
    subscribe(fn) {
      subs.add(fn);
      return () => {
        subs.delete(fn);
      };
    },
  };
}

let state: Store<StudioState> = ownStore(initial);
/**
 * The images this phone sent, by id: the host only echoes the id, so the chat shows them from here.
 * In memory only; after a restart a caught-up message shows a placeholder. Kept in the shell store
 * like the state, so an edit of the Studio doesn't lose the pictures of the current conversation.
 */
let sentStore: Store<Map<string, SentImage>> = ownStore(new Map<string, SentImage>());

/** Take the shell's store: called once by apply(), before the first render. */
export function bindStore(ctx: Context) {
  state = ctx.ui.store<StudioState>('studio.state', initial);
  sentStore = ctx.ui.store<Map<string, SentImage>>('studio.sent', new Map());
}

export const sentImages = {
  get: (id: string) => sentStore.get().get(id),
  set: (id: string, image: SentImage) =>
    sentStore.set((m) => {
      const next = new Map(m);
      next.set(id, image);
      return next;
    }),
  clear: () => sentStore.set(new Map<string, SentImage>()),
};

export const getState = () => state.get();

/**
 * Take the link's word for it: the status, the pairing, the consent, the computer's commands and its
 * checkpoint list. The link owns those (ctx.host); this copies them so one selector is enough.
 */
export function syncHost(host: HostState) {
  const h = host.history;
  update({
    ready: host.ready,
    paired: host.paired,
    url: host.url,
    link: host.status,
    everConnected: host.everConnected,
    rejected: host.rejected,
    pairingTo: host.pairingTo,
    aiConsent: host.consent,
    hostCommands: [...host.commands],
    hostFeatures: [...host.features],
    ...(h ? { checkpoints: h.checkpoints, currentId: h.current, undoId: h.undo } : {}),
  });
}

export function update(patch: Partial<StudioState>) {
  state.set({ ...state.get(), ...patch });
}

const subscribe = (fn: () => void) => state.subscribe(fn);

/**
 * The whole state, or one slice of it: with a selector the component only re-renders when that
 * slice changes. Use one where the whole state isn't needed: a streamed reply updates the store
 * for every few words. The selector must return a stable value (a field, not a new object).
 */
export function useStudio(): StudioState;
export function useStudio<T>(select: (s: StudioState) => T): T;
export function useStudio<T>(select?: (s: StudioState) => T): StudioState | T {
  return useSyncExternalStore<StudioState | T>(subscribe, select ? () => select(state.get()) : getState);
}

// ---------- helpers shared by events and actions ----------
let localId = 0;
export const nextId = (prefix: string) => `${prefix}${++localId}`;

export const pushItem = (item: Item) => update({ items: [...getState().items, item].slice(-200) });

let toastTimer: ReturnType<typeof setTimeout> | null = null;
export function showToast(t: Omit<Toast, 'id'>) {
  if (toastTimer) clearTimeout(toastTimer);
  update({ toast: { ...t, id: Date.now() } });
  toastTimer = t.tone === 'error' ? null : setTimeout(() => update({ toast: null }), 6000);
}
export function dismissToast() {
  if (toastTimer) clearTimeout(toastTimer);
  update({ toast: null });
}
/** Back to the state of a freshly installed app (the phone was reset). */
export function resetState() {
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = null;
  sentImages.clear();
  state.set({ ...initial });
}
