// The Studio's state: what the chrome shows (chat, progress, checkpoints, the notification, the
// sheet) and the link status the user sees. One small store; React reads it with useStudio().
//
// The state lives in `ctx.ui.store('studio.presentation')`, not in a module global: the loader
// re-evaluates plugin code on every swap, so a module-level store would come back empty and lose
// the chat. `bindStore` is called from the plugin's apply(), before anything renders.
import { useSyncExternalStore } from 'react';
import { ROOT, type CheckpointInfo, type PickedImage, type QuestionField, type ShellStore, type StudioLinkState, type UiService } from '@shapeshift/runtime';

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
export type { PickedImage };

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

/**
 * The chrome's state: what it shows (the chat, progress, checkpoints, the notification, the sheet)
 * and the link status the user sees. What the link knows is StudioLinkState's, inherited rather
 * than repeated; fromLink() is where the two shapes meet. `demo` is the one field left out: it
 * answers "is this the demo host", which nothing here renders, so the chrome asks the link itself.
 */
export interface StudioState extends Omit<StudioLinkState, 'demo'> {
  progress: Progress | null;
  items: Item[];
  suggestions: string[];
  /** Images picked for the next message. */
  attachments: PickedImage[];
  toast: Toast | null;
  sheet: { open: boolean; tab: Tab };
  pairing: boolean; // the user asked to pair again from the chat
  pairingTo: string | null; // pairing with a code: the address we're connecting to, until it connects or is rejected
  /**
   * A message the app wrote for the user (a starter, the demo's opening), waiting to be sent from
   * the chat once it is connected: through the chat's send, so it asks for consent like a typed one.
   */
  outbox: string | null;
  /**
   * The images this phone sent, by id: the host only echoes the id, so the chat shows them from
   * here. In memory only; after a restart a caught-up message shows a placeholder.
   */
  sent: Record<string, SentImage>;
}

/**
 * The link's fields, as this store's. Typed `Pick<StudioState, Exclude<keyof StudioLinkState,
 * 'demo'>>`: a field added to the link contract then fails the build here, instead of quietly
 * never reaching a screen.
 */
export function fromLink(s: StudioLinkState): Pick<StudioState, Exclude<keyof StudioLinkState, 'demo'>> {
  return {
    ready: s.ready,
    paired: s.paired,
    url: s.url,
    link: s.link,
    everConnected: s.everConnected,
    rejected: s.rejected,
    // Copied, not kept as the link's array: the store's snapshot is new, so a selector sees a change.
    checkpoints: [...s.checkpoints], // oldest first; the empty app (ROOT_ID) is implied before them
    currentId: s.currentId, // which checkpoint the app is on now (ROOT_ID: the empty app)
    undoId: s.undoId, // where undo goes (a checkpoint or ROOT_ID); null: nothing to undo
    hostCommands: [...s.hostCommands], // the names the computer runs for this phone, from its welcome
    hostFeatures: [...s.hostFeatures], // what it can do that older hosts can't (HOST_FEATURES)
    appEmpty: s.appEmpty, // no plugin shows a home screen: onboarding is visible
    aiConsent: s.aiConsent, // messages may go to the AI agent (asked once, before the first message)
  };
}

const initial: StudioState = {
  ready: false,
  paired: false,
  url: null,
  link: 'idle',
  everConnected: false,
  rejected: null,
  progress: null,
  items: [],
  checkpoints: [],
  currentId: null,
  undoId: null,
  suggestions: [],
  hostCommands: [],
  hostFeatures: [],
  attachments: [],
  toast: null,
  sheet: { open: false, tab: 'chat' },
  appEmpty: true,
  pairing: false,
  pairingTo: null,
  aiConsent: false,
  outbox: null,
  /** The images this phone sent, by id: kept here because a plugin swap re-evaluates this module. */
  sent: {},
};

/** Where the shell keeps this state: one key, so a swap of the chrome finds the chat where it was. */
const STORE_KEY = 'studio.presentation';

/** The store the shell keeps (ctx.ui.store): the one place this state lives. */
let shell: ShellStore<StudioState> | null = null;

export function bindStore(store: ShellStore<StudioState>) {
  shell = store;
}

/** The shell's store for this chrome (`ctx.ui.store`): the chat and the rest survive a plugin swap. */
export function bindShell(ui: Pick<UiService, 'store'>) {
  bindStore(ui.store<StudioState>(STORE_KEY, initial));
}

/** Before bindStore (a component on its own in a test), a local store does just as well. */
function store(): ShellStore<StudioState> {
  if (!shell) {
    let value = { ...initial };
    const listeners = new Set<() => void>();
    shell = {
      get: () => value,
      set(next) {
        value = typeof next === 'function' ? (next as (prev: StudioState) => StudioState)(value) : next;
        for (const l of [...listeners]) l();
      },
      subscribe(fn) {
        listeners.add(fn);
        return () => {
          listeners.delete(fn);
        };
      },
    };
  }
  return shell;
}

export const getState = () => store().get();

export function update(patch: Partial<StudioState>) {
  store().set((state) => ({ ...state, ...patch }));
}

/** The images this phone sent, by id: the host only echoes the id, so the chat shows them from here. */
export const sentImage = (id: string): SentImage | undefined => getState().sent[id];
export const rememberSent = (image: SentImage) => update({ sent: { ...getState().sent, [image.id]: image } });

/**
 * The whole state, or one slice of it: with a selector the component only re-renders when that
 * slice changes. Use one where the whole state isn't needed: a streamed reply updates the store
 * for every few words. The selector must return a stable value (a field, not a new object).
 */
export function useStudio(): StudioState;
export function useStudio<T>(select: (s: StudioState) => T): T;
export function useStudio<T>(select?: (s: StudioState) => T): StudioState | T {
  const s = store();
  return useSyncExternalStore<StudioState | T>(s.subscribe, select ? () => select(s.get()) : s.get);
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
  update({ ...initial });
}
