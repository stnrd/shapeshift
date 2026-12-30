// The device link as a service (`ctx.studio`): what the Studio's chrome may ask of the computer
// and what it needs to know about the link. One contract, one implementation in the Studio
// (apps/studio/src/state/connection.ts), one stub everywhere else (the pre-check, an exported app).
//
// The chrome is plugin code, so it cannot reach the device client or the phone's storage itself:
// everything it needs from them comes through here. What it does NOT give is presentation: host
// chat events arrive raw (onEvent) and the chrome turns them into chat items (events.ts), because
// how a turn is shown is the chrome's business, not transport.
import type { ChatEventBody, ChatImage, ChatSnapshot, CheckpointInfo, QuestionValue, Reject } from '@shapeshift/protocol';

/** What the link is doing. 'idle': not started, or unpaired. */
export type LinkState = 'idle' | 'connecting' | 'connected' | 'disconnected' | 'rejected';

/** An image the user picked for the next message. */
export interface PickedImage {
  /** Sent to the host, which echoes it in the 'user' chat event. */
  id: string;
  uri: string;
  mime: string;
  base64: string;
  width: number;
  height: number;
}

export type PickSource = 'library' | 'camera';

/** Picked images, or why there are none (no permission, no camera, the picker itself failed). */
export type PickResult = { images: PickedImage[] } | { problem: 'permission' | 'no-camera' | 'failed'; message?: string };

/** What the chrome needs to know about the link, as one snapshot. */
export interface StudioLinkState {
  /** The app has started: the link booted (or failed to) and the chrome can render. */
  ready: boolean;
  paired: boolean;
  /** The computer the phone is paired with, or the one it is trying to reach. */
  url: string | null;
  link: LinkState;
  everConnected: boolean;
  rejected: Reject | null;
  /** What the computer can do that older ones can't (HOST_FEATURES), from its welcome. */
  hostFeatures: readonly string[];
  /** The commands the computer runs for this phone, from its welcome. */
  hostCommands: readonly string[];
  /** The computer's checkpoint list (kept on the phone, so it also shows offline). */
  checkpoints: readonly CheckpointInfo[];
  /** Which checkpoint the app is on now (ROOT: the empty app). */
  currentId: string | null;
  /** Where undo goes (a checkpoint or ROOT); null: nothing to undo. */
  undoId: string | null;
  /** The user allowed their messages to go to the AI agent (asked once, before the first message). */
  aiConsent: boolean;
  /** No plugin registers a home screen: the chrome shows onboarding instead of the app. */
  appEmpty: boolean;
  /** The computer is the demo host inside the app (demo/), not a machine. */
  demo: boolean;
}

/** Durable preferences of the chrome. Namespaced: they don't collide with the link's own keys. */
export interface StudioPrefs {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
}

/** The device link, as the chrome (a plugin) sees it. */
export interface StudioLink {
  /** Where a computer on this machine listens unless it says otherwise (for the pairing form). */
  readonly defaultUrl: string;
  /** The current snapshot. Its identity changes when something in it changes (useSyncExternalStore). */
  state(): StudioLinkState;
  subscribe(fn: () => void): () => void;

  chat(text: string, images?: ChatImage[]): void;
  answer(id: string, value: Record<string, QuestionValue>): void;
  stop(): void;
  undo(): void;
  /** Go to a checkpoint (an id from `checkpoints`, or ROOT). Only for a host with the 'rollback' feature. */
  rollback(to: string): void;
  reset(): void;
  /** Have the computer run one of its commands (`/project-open 2` is ('project-open', '2')). */
  command(name: string, args?: string): void;
  pair(url: string, token: string): Promise<void>;
  /** Pair with the demo host that lives in the app: a first look, and what App Review uses. */
  startDemo(): Promise<void>;
  /** The user allowed (or took back) sending their messages to the AI agent (App Store 5.1.2). */
  consent(allow: boolean): void;
  /** Forget the pairing and delete the app data on this phone (the computer's project is untouched). */
  unpair(): Promise<void>;
  /** Pick images for a message. The image picker is Studio-only, so it lives behind this call. */
  pickImages(source: PickSource, max: number): Promise<PickResult>;
  /** Durable preferences of the chrome (the change button's position, for one). */
  prefs: StudioPrefs;

  /** A host chat event, raw: the chrome decides what it shows. `at`: when it happened. */
  onEvent(fn: (e: ChatEventBody, at: number) => void): () => void;
  /** The whole conversation, on connect and after a project switch: the chat is built from it again. */
  onSnapshot(fn: (s: ChatSnapshot) => void): () => void;

  /** The message the app wants to send for the user (the demo's opening), or null. */
  opening(): string | null;
  /** The app became empty (`true`) or got a home screen again (`false`). */
  setAppEmpty(empty: boolean): void;
}

/** Nothing is connected: what the pre-check and an exported app get. */
export const EMPTY_LINK_STATE: StudioLinkState = Object.freeze({
  // Ready and paired, and not empty, so the chrome renders its frame around the app: the pre-check
  // then renders the real chrome with the real home screen, which is where this design can break.
  ready: true,
  paired: true,
  url: null,
  link: 'idle',
  everConnected: false,
  rejected: null,
  hostFeatures: Object.freeze([]) as readonly string[],
  hostCommands: Object.freeze([]) as readonly string[],
  checkpoints: Object.freeze([]) as readonly CheckpointInfo[],
  currentId: null,
  undoId: null,
  aiConsent: false,
  appEmpty: false,
  demo: false,
});

/** A link to nothing: no computer, no settings, no images. */
export function createStubLink(): StudioLink {
  let state = EMPTY_LINK_STATE;
  const listeners = new Set<() => void>();
  return {
    defaultUrl: 'ws://localhost:8787',
    state: () => state,
    subscribe(fn) {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
    chat() {},
    answer() {},
    stop() {},
    undo() {},
    rollback() {},
    reset() {},
    command() {},
    pair: async () => {},
    startDemo: async () => {},
    consent: () => {},
    unpair: async () => {},
    pickImages: async () => ({ images: [] }),
    prefs: { get: async () => null, set: async () => {} },
    onEvent: () => () => {},
    onSnapshot: () => () => {},
    opening: () => null,
    setAppEmpty(empty) {
      if (state.appEmpty === empty) return;
      state = Object.freeze({ ...state, appEmpty: empty });
      for (const l of [...listeners]) l();
    },
  };
}
