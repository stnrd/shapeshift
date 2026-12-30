// The device link as plugins see it: the `host` service the Studio registers before it loads any
// plugin, and the React view of it (useHost). No device link code lives here: the Studio's
// host/service.ts owns the client, the pairing and the protocol. This file is types plus the one
// implementation every plugin gets where there is no host: an exported app, or a pre-check.
//
//   ctx.host.chat('make it blue')     send a message (with images)
//   ctx.host.undo()                   back to the previous version
//   useHost()                         { status, history, commands, ... }, re-rendering on changes
//   ctx.on('host/chat', …)            what the computer says, as it says it
//
// The service speaks the protocol and nothing else: what a chat event means for the screen (a
// change card, a toast, a progress bar) is the plugin's business (that is the Studio itself).
import type { ChatEvent, ChatImage, ChatSnapshot, CommandReply, History, PairLink, QuestionValue } from '@shapeshift/protocol';

/** What the link is doing. 'idle': not started or after /unpair. The device client's own status. */
type LinkState = 'idle' | 'connecting' | 'connected' | 'disconnected' | 'rejected';

/**
 * Everything the link knows, in one object: what useHost() returns and what `host.state` holds.
 * A new object on every change (so React can compare it), and only plain values: a plugin may keep
 * it in state.
 */
export interface HostState {
  /** The phone finished starting: the pairing and the cached plugins are loaded. */
  ready: boolean;
  status: LinkState;
  /** Why the computer refused this phone (a `reject` message), until the next pairing. */
  rejected: { reason: string; supported?: number[] } | null;
  /** This phone is paired with a computer (or the demo). */
  paired: boolean;
  /** The address of the computer it pairs with; null before the first pairing. */
  url: string | null;
  /** It has been connected since the app started: "reconnecting" instead of "connecting". */
  everConnected: boolean;
  /** Pairing with a code: the address being tried, until it connects or is refused. */
  pairingTo: string | null;
  /** The user allowed their messages and images to go to the AI agent (App Store 5.1.2). */
  consent: boolean;
  /** The /commands the computer runs for this phone (from its welcome). */
  commands: readonly string[];
  /** What the computer can do that older hosts can't (HOST_FEATURES, from its welcome). */
  features: readonly string[];
  /** The checkpoint list, from the computer's git history. Null until the first one arrives. */
  history: History | null;
  /** The address a Studio on this computer listens on unless it says otherwise (the placeholder). */
  defaultUrl: string;
  /** The address of the demo host inside the app (demo://shapeshift): a pairing with no computer. */
  demoUrl: string;
}

/**
 * What the link reports, as it happens: the protocol's messages (`chat`, `snapshot`,
 * `command-reply`), its own state (`state`), and the two ways a pairing can end (`pair-failed`,
 * `reset`). `pair-link` comes from the shell: the OS opened a pair link.
 */
export interface HostEvents {
  /** A chat event from the computer: what the agent said and did. */
  chat: ChatEvent;
  /** The conversation so far, on connect and after a project switch. */
  snapshot: ChatSnapshot;
  /** What a /command run on the computer printed. */
  'command-reply': CommandReply;
  /** Everything the link knows changed: the status, the pairing, the commands, the checkpoints. */
  state: HostState;
  /** Pairing with a code could not reach the computer; `local`: it points at this phone. */
  'pair-failed': { url: string; local: boolean };
  /** The phone was unpaired and wiped: everything that belonged to that pairing is gone. */
  reset: null;
  /** A pair link the OS handed to the shell (the app's scheme, not the Studio's). */
  'pair-link': PairLink;
}

/** The `host` service plugins get as `ctx.host` (in the Studio; an export has none). */
export interface HostService {
  /** The link now. Changes come with the 'host/state' event (and useHost). */
  readonly state: HostState;
  /** Call `fn` after every change to `state`; returns the unsubscribe. */
  subscribe(fn: () => void): () => void;
  /**
   * Listen for what the link reports (see HostEvents), and stop with what `on` returns:
   * `ctx.effect(() => ctx.host.on('chat', …), 'studio:chat')`. A listener the plugin leaves behind
   * would go on drawing into the next version's screen.
   */
  on<E extends keyof HostEvents>(event: E, listener: (payload: HostEvents[E]) => void): () => void;

  // ---- the protocol ----
  /** Send a message from the chat, with the images picked for it. */
  chat(text: string, images?: readonly ChatImage[]): void;
  /** Back to the previous version ('undo'; right after an undo it is a redo). */
  undo(): void;
  /** Go to a checkpoint (an id from history, or ROOT for the empty app). */
  rollback(to: string): void;
  /** Stop the agent's running turn; what it changed so far is kept. */
  stop(): void;
  /** Start from scratch: remove every plugin of the project except the Studio (undoable). */
  reset(): void;
  /** Answer the agent's open question. */
  answer(id: string, answer: Record<string, QuestionValue>): void;
  /** Run one of the computer's commands (a name from `state.commands`). */
  command(name: string, args: string): void;

  // ---- pairing ----
  /** Pair with the computer at `url`, showing the one-time code `token`. */
  pair(url: string, token: string): void;
  /**
   * Pair with the demo host inside the app. `t` translates what that host says (its suggestions,
   * the cards of the changes it makes), so the demo speaks the user's language like the rest.
   * Returns the demo's opening message: the chat queues it, as any first message.
   */
  startDemo(t: (text: string) => string): string;
  /** Forget the computer, delete this phone's copy of the app data and unload the plugins. */
  unpair(): Promise<void>;
  /** The app came back to the foreground (or the network did): reconnect now. */
  wake(): void;
  /** The user answered the AI consent dialog. */
  setConsent(yes: boolean): void;
  /**
   * The Studio's t(), for what the demo host inside the app says (its suggestions, the cards of the
   * changes it makes). The Studio sets it when it applies; until then the demo speaks English.
   */
  setTexts(t: (text: string) => string): void;

  // ---- this phone's own settings ----
  /** A setting kept with the pairing (not in the app's data): get and set. */
  getPref(key: string): Promise<string | null>;
  setPref(key: string, value: string): Promise<void>;
}

/** What a phone without a host reports: an exported app, or a pre-check. */
export const IDLE_HOST_STATE: HostState = Object.freeze({
  ready: true,
  status: 'idle' as LinkState,
  rejected: null,
  paired: false,
  url: null,
  everConnected: false,
  pairingTo: null,
  consent: false,
  commands: Object.freeze([]) as readonly string[],
  features: Object.freeze([]) as readonly string[],
  history: null,
  defaultUrl: 'ws://localhost:8787',
  demoUrl: '',
});

const NO_CHANGE = () => {};

/**
 * A host that does nothing, for the places where plugin code runs without one: a pre-check (which
 * renders every slot of a project, the Studio's included) and an export. Everything it does is
 * ignored and its state never changes, so plugin code runs unchanged and shows its unpaired self.
 */
export function createIdleHost(): HostService {
  return {
    state: IDLE_HOST_STATE,
    subscribe: () => NO_CHANGE,
    on: () => NO_CHANGE,
    chat: () => {},
    undo: () => {},
    rollback: () => {},
    stop: () => {},
    reset: () => {},
    answer: () => {},
    command: () => {},
    pair: () => {},
    startDemo: () => '',
    unpair: async () => {},
    wake: () => {},
    setConsent: () => {},
    setTexts: () => {},
    getPref: async () => null,
    setPref: async () => {},
  };
}

