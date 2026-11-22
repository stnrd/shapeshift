// The device link between the host and the Studio (phone): JSON messages over a WebSocket,
// `t` is the message type. Shared by packages/host and packages/runtime.
//
//   host   -> device  challenge { nonce, hostId }
//   device -> host    hello     { v, deviceId, fingerprint, have[], auth: { pairToken } | { mac } }
//   host   -> device  reject    { reason: 'auth' | 'fingerprint' | 'protocol', ... }   (no retry)
//   host   -> device  welcome   { secret?, busy?, commands? } secret only on first pairing; busy = an agent turn is running
//   host   -> device  state     { rev, workspace, checkpoint, plugins: { name: hash } }   desired state
//   host   -> device  history   { checkpoints[], current, undo }   the checkpoint list (on connect and every change)
//   device -> host    need      { hashes[] }       code missing from the device cache
//   host   -> device  code      { hash, code, mac } mac = HMAC(secret, 'code:' + hash)
//   device -> host    applied   { rev, results: { name: { ok, hash, error?, skipped? } } }
//   device -> host    event     loader events: loaded, load-failed, render-error, rolled-back, committed, code-rejected
//   device -> host    chat      { text, images? }  a message typed in the chat sheet, with attached images (base64)
//   host   -> device  chat-snapshot { entries[], live? }   the conversation so far, on connect and after a workspace switch
//   host   -> device  chat      { type, ... }      chat events as they happen, see ChatEvent
//   device -> host    undo      roll back the last agent turn
//   device -> host    stop      stop the running agent turn (what it changed so far is kept, undoable)
//   device -> host    reset     start from scratch: remove every plugin from the workspace (undoable)
//   device -> host    answer    { id, answer }     the user's answer to an open question (chat event 'question')
//   device -> host    command   { name, args }     a /command typed in the chat bar (one of welcome.commands)
//   host   -> device  command-reply { name, text }  what the command printed; may come more than once, or later
//   host   -> device  ping      heartbeat; device answers pong
//
// The host sends desired state, not commands: rollback, reconnect and first boot all use the
// same path. Code is content-addressed, so a rollback to a version the device has seen
// transfers no code.

export const PROTOCOL = 1;

/** What this Studio binary is, so the host can refuse plugins built for another one. */
export type Fingerprint = Record<string, string>;

/**
 * Native modules in the Studio binary that plugins may import: name -> version
 * (apps/studio/package.json). The one list: the fingerprint, the host's nativeManifest, the
 * Studio's module map and the pre-check mocks are all derived from or checked against it.
 */
export const NATIVE_MODULES = {
  "react-native-vision-camera": "5.2.4",
  "react-native-vision-camera-barcode-scanner": "5.2.4",
  "react-native-webview": "17.1.0",
  "react-native-haptic-feedback": "3.0.0",
} as const satisfies Record<string, string>;

export type NativeModuleId = keyof typeof NATIVE_MODULES;

/** What the current Studio build reports in `hello`. */
export const STUDIO_FINGERPRINT: Fingerprint = {
  runtime: "studio-0.1",
  rn: "0.88.1",
  hermes: "260318099.0.5",
  native: Object.entries(NATIVE_MODULES)
    .map(([name, version]) => `${name}@${version}`)
    .join(","),
};

/** Plugin name -> content hash of its compiled code. */
export type PluginSet = Record<string, string>;

// ---------------- host -> device ----------------

export interface Challenge {
  t: "challenge";
  nonce: string;
  hostId?: string;
}

export interface Reject {
  t: "reject";
  reason: string;
  [k: string]: unknown;
}

export interface Welcome {
  t: "welcome";
  /** Only on first pairing; signs every later hello and every code message. */
  secret?: string;
  /**
   * An agent turn (or undo) is running right now. A device that reconnects after a host restart
   * would otherwise keep waiting for the end of a turn the host no longer knows about.
   */
  busy?: boolean;
  /**
   * The host's terminal menu commands the phone may run too (`command`), in menu order. The phone
   * lists them when "/" is typed in the chat bar, next to its own (/unpair).
   */
  commands?: CommandInfo[];
}

export interface State {
  t: "state";
  rev: number;
  /**
   * The host workspace (app) the plugins belong to. The device keeps each app's data apart, and
   * a state for another workspace is a switch: the device unloads every plugin first.
   */
  workspace?: string;
  checkpoint?: string;
  plugins: PluginSet;
  /** Apply even if rev is not newer, and retry hashes that failed on this device before. */
  force?: boolean;
}

// ---------------- checkpoints ----------------
// The host's git history is the only record of checkpoints. It sends the phone the list, built from
// git, on connect and after every change, undo or reset; the phone only shows it.

/** The empty app, before the first change (and after starting fresh). */
export const ROOT = "root";

/** One change the user can go back to: an agent turn (with its fix rounds) that changed the plugins. */
export interface CheckpointInfo {
  /** The commit at the end of the turn. */
  id: string;
  title: string;
  summary?: string;
  /** Commit time, ms. */
  at: number;
  /** Made after going back to an earlier checkpoint: this one was skipped over. */
  skipped?: boolean;
}

export interface History {
  t: "history";
  /** Oldest first; the empty app (ROOT) is implied before them. */
  checkpoints: CheckpointInfo[];
  /** The checkpoint the app is on now, or ROOT. */
  current: string;
  /** Where `undo` goes (a checkpoint id or ROOT); null when there is nothing to undo. */
  undo: string | null;
}

/** The title and details of a change, from the agent's reply. */
export interface Summary {
  title: string;
  details: string[];
}

// After a change the agent replies with a title line and a few "- " bullets (AGENTS.md, "Your
// reply"). A reply in another form falls back to sentences: the first one is the title, the next
// two the details, and a bare "Done." is skipped.
export function summarize(reply: string): Summary {
  const clean = (s: string) =>
    s
      .replace(/\*\*|__|`/g, "")
      .replace(/^\s*(#+|[-*•])\s*/, "")
      .replace(/^title:\s*/i, "")
      .replace(/[.!:]+$/, "")
      .trim();
  const lines = reply.split("\n").map((l) => l.trim()).filter(Boolean);
  const bullets = lines.filter((l) => /^[-*•]\s/.test(l));
  if (bullets.length) {
    // A title line and bullets, or only bullets: then the first bullet is the title.
    const [title, ...details] = lines[0] === bullets[0] ? bullets : [lines[0]!, ...bullets];
    return { title: clean(title!), details: details.slice(0, 2).map(clean).filter(Boolean) };
  }
  const sentences = (reply.match(/[^.!?\n]+[.!?]*/g) ?? []).map((s) => s.trim()).filter(Boolean);
  while (sentences.length > 1 && /^(done|sure|ok(ay)?|all set)[.!]*$/i.test(sentences[0] ?? "")) sentences.shift();
  const strip = (s: string) => s.replace(/[.!]+$/, "");
  const title = strip(sentences[0] ?? "Changed your app");
  return { title, details: sentences.slice(1, 3).map(strip) };
}

export interface Code {
  t: "code";
  hash: string;
  code: string;
  mac: string;
}

export interface Ping {
  t: "ping";
  at: number;
}

export type ChatEventType =
  | "user"
  | "text"
  | "tool"
  | "status"
  | "turn-end"
  | "rolled-back"
  | "error"
  | "question"
  | "answered";

// ---------------- questions ----------------
// The agent can stop mid-turn and ask the user something (OpenCode's question tool, a "form"). The
// turn waits until the phone sends an `answer`. Field shapes follow OpenCode's form fields.

/** One answer value: text, a number, yes/no, or several picked options. */
export type QuestionValue = string | number | boolean | string[];

export interface QuestionOption {
  value: string;
  label: string;
  description?: string;
}

export interface QuestionField {
  key: string;
  /** "string" (free text, or one of `options`), "multiselect", "boolean", "number", "integer", ... */
  type: string;
  title?: string;
  description?: string;
  options?: QuestionOption[];
  /** The user may type their own answer instead of picking an option. */
  custom?: boolean;
  required?: boolean;
  placeholder?: string;
  minItems?: number;
  maxItems?: number;
  default?: QuestionValue;
}

/** Chat event 'question': { id, turn, title, fields }. Answered (or dropped) by a chat event 'answered': { id, text?, cancelled? }. */
export interface Question {
  id: string;
  title: string;
  fields: QuestionField[];
}

/** One step of the agent's turn, streamed to the chat sheet. */
export interface ChatEvent extends ChatEventBody {
  t: "chat";
}

/** A chat event as the chat bridge produces it, before the host sends it. */
export interface ChatEventBody {
  type: ChatEventType;
  turn?: number;
  text?: string;
  delta?: string;
  name?: string;
  path?: string;
  phase?: string;
  detail?: string;
  message?: string;
  outcome?: string;
  errors?: Record<string, string[]>;
  held?: string[];
  fixes?: number;
  /** turn-end: whether the plugins changed. A turn that only answered or asked something changes nothing. */
  changed?: boolean;
  /** turn-end: the user stopped the turn (outcome 'interrupted'); no fix rounds followed. */
  stopped?: boolean;
  /** turn-end: the change's title and details (also stored in the checkpoint). */
  summary?: Summary;
  /** rolled-back: the checkpoint the app is on now (ROOT for the empty app); `title` is its title. */
  current?: string;
  /** question / answered */
  id?: string;
  title?: string;
  fields?: QuestionField[];
  cancelled?: boolean;
  /** user: the images attached to the message, by ChatImage.id (the image data isn't sent back). */
  images?: { id: string }[];
  [k: string]: unknown;
}

// ---------------- the conversation ----------------
// What the conversation consists of, kept by the host (one append-only log per workspace) so it
// survives restarts and can be replayed to a phone. Live progress (text deltas, status, tool
// calls) isn't part of it: a whole reply is one entry.

/** A message's attached images, by ChatImage.id (the image data isn't sent back). */
export type ChatImageRef = { id: string };

/** How a turn ended: its result, as the chat shows it. */
export interface TurnEndEntry {
  type: "turn-end";
  turn: number;
  outcome: "succeeded" | "failed" | "interrupted";
  /** Whether the plugins changed. A turn that only answered or asked something changes nothing. */
  changed: boolean;
  error?: string | undefined;
  /** The turn's last checkpoint. */
  commit: string;
  summary: Summary;
  /** Plugin -> problems, for plugins that did not compile or were held back. */
  errors: Record<string, string[]>;
  held: string[];
  fixes: number;
  ms: number;
  /** The user stopped the turn (outcome 'interrupted'); no fix rounds followed. */
  stopped?: boolean;
}

export type ChatEntry =
  | { type: "user"; turn: number; text: string; images?: ChatImageRef[] }
  /** What the agent said, up to the end of its turn or up to a question it asked. */
  | { type: "reply"; turn: number; text: string }
  | { type: "question"; turn: number; id: string; title: string; fields: QuestionField[] }
  /** The question was answered (`text`: the answer as the chat shows it) or dropped (`cancelled`). */
  | { type: "answered"; turn: number; id: string; text?: string; cancelled?: boolean; images?: ChatImageRef[] }
  | TurnEndEntry
  /** Undo or a rollback: `current` is the checkpoint the app is on now (ROOT: empty), `title` its title. */
  | { type: "rolled-back"; commit: string; to: string; current: string; title?: string }
  /** Started from scratch: no plugins, and a new agent session. */
  | { type: "reset" };

/** An entry as it is kept: numbered from 1 in the order it was added, with the time (ms). */
export interface NumberedEntry {
  seq: number;
  at: number;
  entry: ChatEntry;
}

/**
 * The conversation so far, sent on connect and after a workspace switch: the phone builds its chat
 * from it (replacing what it showed), then follows the chat events. `live` is the turn (or undo)
 * running now: what the agent has said since its last entry, and the last status phase, so a phone
 * that connects mid-turn still sees it.
 */
export interface ChatSnapshot {
  t: "chat-snapshot";
  entries: NumberedEntry[];
  live?: LiveTurn;
}

export interface LiveTurn {
  turn?: number;
  /** The last status phase: working, checking, fixing, waiting, stopping, undoing. */
  phase: string;
  /** What the agent has said so far and isn't an entry yet. */
  text: string;
}

/** A command of the host's terminal menu (`/name args`), as the phone lists it. */
export interface CommandInfo {
  name: string;
  /** What it does, as the terminal menu says it. */
  label: string;
  /** What it takes, e.g. "<name>"; missing when it takes nothing. */
  args?: string;
}

/** What a command the phone ran printed, for the device that ran it. */
export interface CommandReply {
  t: "command-reply";
  name: string;
  text: string;
}

export type HostMessage =
  | Challenge
  | Reject
  | Welcome
  | State
  | Code
  | Ping
  | History
  | ChatSnapshot
  | CommandReply
  | ChatEvent;

// ---------------- device -> host ----------------

export interface Hello {
  t: "hello";
  v: number;
  deviceId: string;
  fingerprint: Fingerprint;
  have: string[];
  auth: { pairToken: string | undefined } | { mac: string };
  /** The phone's language as a BCP 47 tag (e.g. "nl-NL"), so the agent writes the app in it. Optional: older Studios don't send it. */
  locale?: string;
}

export interface Need {
  t: "need";
  hashes: string[];
}

export interface ApplyResult {
  ok: boolean;
  hash?: string;
  error?: string;
  skipped?: string;
  unchanged?: boolean;
  unloaded?: boolean;
}

export interface Applied {
  t: "applied";
  rev: number;
  results: Record<string, ApplyResult>;
}

/** What the plugin loader reports: loaded, load-failed, render-error, rolled-back, data-*, ... */
export interface LoaderEvent {
  type: string;
  name?: string | undefined;
  hash?: string | undefined;
  error?: string;
  [k: string]: unknown;
}

export type DeviceEvent = { t: "event" } & LoaderEvent;

/** An image attached to a chat message, e.g. a mockup of what the user wants. */
export interface ChatImage {
  /** Picked by the phone, unique per image ([A-Za-z0-9_-], up to 64); the 'user' chat event echoes it. */
  id: string;
  /** One of IMAGE_TYPES. */
  mime: string;
  /** The image, base64 (no data: prefix). The phone scales it down first (IMAGE_MAX_SIDE). */
  data: string;
}

/** The image types the host accepts. */
export const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;
/** At most this many images per message. */
export const IMAGE_MAX_COUNT = 4;
/** At most this many bytes per image (decoded). */
export const IMAGE_MAX_BYTES = 5 * 1024 * 1024;
/** The phone scales images down to this many pixels on the long side (about what models see anyway). */
export const IMAGE_MAX_SIDE = 1568;

export interface ChatMessage {
  t: "chat";
  text: string;
  images?: ChatImage[];
}

export interface Undo {
  t: "undo";
}

/** Stop the running agent turn. The turn ends with outcome 'interrupted' and `stopped`. */
export interface Stop {
  t: "stop";
}

/** Start from scratch: remove every plugin from the workspace. Undo brings them back. */
export interface Reset {
  t: "reset";
}

export interface Answer {
  t: "answer";
  /** The question's id (chat event 'question'). */
  id: string;
  /** Field key -> value. */
  answer: Record<string, QuestionValue>;
}

/** Run a command of the host's menu (one of welcome.commands): `/workspace-open 2`. */
export interface Command {
  t: "command";
  name: string;
  /** The rest of the line after the name, trimmed. */
  args: string;
}

export interface Pong {
  t: "pong";
  at: number;
}

export type DeviceMessage =
  | Hello
  | Need
  | Applied
  | DeviceEvent
  | ChatMessage
  | Undo
  | Stop
  | Reset
  | Answer
  | Command
  | Pong;
