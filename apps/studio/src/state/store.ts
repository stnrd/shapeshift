// The Studio's state: what the wrapper shows (chat, progress, checkpoints, the notification, the
// sheet) and the link status. One small store; React reads it with useStudio().
import { useSyncExternalStore } from 'react';
import { ROOT, type CheckpointInfo, type DeviceStatus, type QuestionField } from '@shapeshift/runtime';
import type { PreviewPlatform } from './preview-platform';

export type { PreviewPlatform } from './preview-platform';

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
  link: DeviceStatus['state'];
  everConnected: boolean;
  rejected: DeviceStatus['rejected'];
  progress: Progress | null;
  items: Item[];
  // From the host's 'history' message (kept on the device, so it also shows offline):
  checkpoints: Checkpoint[]; // oldest first; the empty app (ROOT_ID) is implied before them
  currentId: string | null; // which checkpoint the app is on now (ROOT_ID: the empty app)
  undoId: string | null; // where undo goes (a checkpoint or ROOT_ID); null: nothing to undo
  suggestions: string[];
  /** The names of the commands the computer runs for this phone (from the host's welcome). */
  hostCommands: string[];
  /** What the computer can do that older hosts can't (HOST_FEATURES, from the host's welcome). */
  hostFeatures: string[];
  /** Images picked for the next message. */
  attachments: PickedImage[];
  toast: Toast | null;
  sheet: { open: boolean; tab: Tab };
  appEmpty: boolean; // no plugin shows a home screen: onboarding is visible
  previewPlatform: PreviewPlatform;
  pairing: boolean; // the user asked to pair again from the chat
  pairingTo: string | null; // pairing with a code: the address we're connecting to, until it connects or is rejected
  /** The user allowed their messages to go to the AI agent (asked once, before the first message). */
  aiConsent: boolean;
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
  previewPlatform: 'device',
  pairing: false,
  pairingTo: null,
  aiConsent: false,
  outbox: null,
};

// Kept on globalThis: Metro's Fast Refresh re-runs this module when it is edited, which would
// otherwise reset the chat, checkpoints and the rest to the initial state.
const hot = ((globalThis as any).__shapeshiftStore ??= { state: initial, listeners: new Set<() => void>() }) as {
  state: StudioState;
  listeners: Set<() => void>;
  sent?: Map<string, SentImage>;
};
/**
 * The images this phone sent, by id: the host only echoes the id, so the chat shows them from
 * here. In memory only; after a restart a caught-up message shows a placeholder.
 */
export const sentImages = (hot.sent ??= new Map<string, SentImage>());
const listeners = hot.listeners;

export const getState = () => hot.state;

export function update(patch: Partial<StudioState>) {
  hot.state = { ...hot.state, ...patch };
  for (const l of [...listeners]) l();
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}

/**
 * The whole state, or one slice of it: with a selector the component only re-renders when that
 * slice changes. Use one where the whole state isn't needed: a streamed reply updates the store
 * for every few words. The selector must return a stable value (a field, not a new object).
 */
export function useStudio(): StudioState;
export function useStudio<T>(select: (s: StudioState) => T): T;
export function useStudio<T>(select?: (s: StudioState) => T): StudioState | T {
  return useSyncExternalStore<StudioState | T>(subscribe, select ? () => select(hot.state) : getState);
}

// ---------- helpers shared by events and actions ----------
let localId = 0;
export const nextId = (prefix: string) => `${prefix}${++localId}`;

export const pushItem = (item: Item) => update({ items: [...hot.state.items, item].slice(-200) });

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
  update({ ...initial });
}
