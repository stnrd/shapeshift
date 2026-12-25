// The device link between the host and the Studio (phone): JSON messages over a WebSocket,
// `t` is the message type. Shared by packages/host and packages/runtime.
//
//   host   -> device  challenge { nonce, hostId }
//   device -> host    hello     { v, deviceId, fingerprint, have[], auth: { pairToken } | { mac } }
//   host   -> device  reject    { reason: 'auth' | 'fingerprint' | 'protocol', ... }   (no retry; protocol: supported[], see olderSide)
//   host   -> device  welcome   { secret?, busy?, commands?, features? } secret only on first pairing; busy = an agent turn is running
//   host   -> device  state     { rev, project, checkpoint, plugins: { name: hash } }   desired state
//   host   -> device  history   { checkpoints[], current, undo }   the checkpoint list (on connect and every change)
//   device -> host    need      { hashes[] }       code missing from the device cache
//   host   -> device  code      { hash, code, mac } mac = HMAC(secret, 'code:' + hash)
//   device -> host    applied   { rev, results: { name: { ok, hash, error?, skipped? } } }
//   device -> host    event     loader events: loaded, load-failed, render-error, rolled-back, committed, code-rejected
//   device -> host    chat      { text, images? }  a message typed in the chat sheet, with attached images (base64)
//   host   -> device  chat-snapshot { entries[], live? }   the conversation so far, on connect and after a project switch
//   host   -> device  chat      { type, ... }      chat events as they happen, see ChatEvent
//   device -> host    undo      roll back the last agent turn
//   device -> host    rollback  { to }             go to any checkpoint, back or forward (hosts with the 'rollback' feature)
//   device -> host    stop      stop the running agent turn (what it changed so far is kept, undoable)
//   device -> host    reset     start from scratch: remove every plugin from the project (undoable)
//   device -> host    answer    { id, answer }     the user's answer to an open question (chat event 'question')
//   device -> host    command   { name, args }     a /command typed in the chat bar (one of welcome.commands)
//   host   -> device  projects-deleted { ids }  the phone deletes these projects' app data; on connect and when it happens
//   host   -> device  command-reply { name, text }  what the command printed; may come more than once, or later
//   host   -> device  ping      heartbeat; device answers pong
//
// The host sends desired state, not commands: rollback, reconnect and first boot all use the
// same path. Code is content-addressed, so a rollback to a version the device has seen
// transfers no code.

export const PROTOCOL = 1;

/**
 * After a `reject { reason: 'protocol', supported }`: which side has to be updated. A phone that
 * speaks a newer version than every one the host supports needs a newer host; any other mismatch
 * (an older phone, or a hello without a version) needs a newer app.
 */
export function olderSide(device: unknown, supported: readonly number[]): "app" | "host" {
  return typeof device === "number" && supported.length > 0 && device > Math.max(...supported) ? "host" : "app";
}

/** What this Studio binary is, so the host can refuse plugins built for another one. */
export type Fingerprint = Record<string, string>;

/** Who a native package in the Studio binary is for. */
export type NativeScope =
  | "plugin" // plugins may import it
  | "always" // the app shell needs it, in the Studio and in every export
  | "studio"; // not for plugins; in an export only when a package the app uses requires it

/** A native package in the Studio binary, with what it needs around it in the native projects. */
export interface NativePackage {
  /** The installed version (apps/studio/package.json). */
  version: string;
  scope: NativeScope;
  /** Other native packages it needs in the binary (its native peer dependencies). */
  requires?: readonly string[];
  ios?: {
    /** Lowest iOS version it supports, when that is higher than React Native's. */
    minVersion?: string;
    /** Info.plist usage strings it needs: key -> default text. `{name}` is the app's display name. */
    usage?: Readonly<Record<string, string>>;
  };
  android?: {
    /** Permissions the app has to declare for it. */
    permissions?: readonly string[];
    /** Permissions the library's own manifest declares that the app doesn't need. */
    removePermissions?: readonly string[];
  };
}

/**
 * Every native package in the Studio binary (the capability table). The one
 * list: NATIVE_MODULES, the fingerprint, the host's nativeManifest, the Studio's module map, the
 * pre-check mocks and the generated native files (Info.plist, Android manifest) all come from it.
 */
export const NATIVE_PACKAGES = {
  "react-native-vision-camera": {
    version: "5.2.4",
    scope: "plugin",
    requires: ["react-native-nitro-modules", "react-native-nitro-image"],
    ios: { usage: { NSCameraUsageDescription: "{name} uses the camera to take photos." } },
    android: { permissions: ["android.permission.CAMERA"] },
  },
  "react-native-vision-camera-barcode-scanner": {
    version: "5.2.4",
    scope: "plugin",
    requires: ["react-native-vision-camera"],
    ios: { minVersion: "15.5" }, // ML Kit
  },
  "react-native-webview": { version: "17.1.0", scope: "plugin" },
  "react-native-haptic-feedback": { version: "3.0.0", scope: "plugin" },
  "react-native-svg": { version: "15.16.0", scope: "plugin" },
  "react-native-reanimated": { version: "4.7.1", scope: "plugin", requires: ["react-native-worklets"] },
  "react-native-worklets": { version: "0.13.1", scope: "plugin" },
  "react-native-gesture-handler": { version: "3.4.0", scope: "plugin" },

  "@react-native-async-storage/async-storage": { version: "3.1.1", scope: "always" },
  "react-native-safe-area-context": { version: "5.11.0", scope: "always" },
  "react-native-screens": { version: "4.30.1", scope: "always" },

  "react-native-nitro-modules": { version: "0.37.1", scope: "studio" },
  "react-native-nitro-image": { version: "0.15.2", scope: "studio", requires: ["react-native-nitro-modules"] },
  "react-native-image-picker": {
    version: "8.3.0",
    scope: "studio",
    ios: {
      usage: {
        NSCameraUsageDescription: "{name} uses the camera to take photos.",
        NSPhotoLibraryUsageDescription: "{name} lets you pick photos from your library.",
      },
    },
  },
} as const satisfies Record<string, NativePackage>;

export type NativePackageId = keyof typeof NATIVE_PACKAGES;

/** The native packages plugins may import. */
export type NativeModuleId = {
  [K in NativePackageId]: (typeof NATIVE_PACKAGES)[K]["scope"] extends "plugin" ? K : never;
}[NativePackageId];

/** Native modules in the Studio binary that plugins may import: name -> version. */
export const NATIVE_MODULES = Object.fromEntries(
  Object.entries(NATIVE_PACKAGES)
    .filter(([, p]) => p.scope === "plugin")
    .map(([name, p]) => [name, p.version]),
) as { readonly [K in NativeModuleId]: (typeof NATIVE_PACKAGES)[K]["version"] };

/** What the current Studio build reports in `hello`. */
export const STUDIO_FINGERPRINT: Fingerprint = {
  runtime: "studio-0.1",
  rn: "0.88.1",
  hermes: "260318099.0.5",
  native: Object.entries(NATIVE_MODULES)
    .map(([name, version]) => `${name}@${version}`)
    .join(","),
};

/**
 * Earlier Studio builds the host also accepts: STUDIO_FINGERPRINT as it was in them. A new build
 * takes days to reach every phone, so list the previous one here when making one, and drop it when
 * it is hardly used anymore. The agent only uses native modules that every build here has too, so a
 * module added in the new build becomes available when the older ones are dropped.
 *
 * Only list a build that runs what the host compiles now: not one with another React Native
 * major/minor version or Hermes bytecode, or with a native module whose changed version plugins notice.
 */
export const OLDER_STUDIO_BUILDS: readonly Fingerprint[] = [];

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
   * The commands (COMMANDS) this host runs for the phone (`command`). The phone lists them when "/"
   * is typed in the chat bar, next to its own; names it doesn't know are left out.
   */
  commands?: string[];
  /** What this host can do that older ones can't (HOST_FEATURES). A host from before this field sends none. */
  features?: string[];
}

/** 'rollback': takes the `rollback` message. */
export const HOST_FEATURES = ["rollback"] as const;
export type HostFeature = (typeof HOST_FEATURES)[number];

export interface State {
  t: "state";
  rev: number;
  /**
   * The host project (app) the plugins belong to. The device keeps each app's data apart, and
   * a state for another project is a switch: the device unloads every plugin first.
   */
  project?: string;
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
// What the conversation consists of, kept by the host (one append-only log per project) so it
// survives restarts and can be replayed to a phone. Live progress (text deltas, status, tool
// calls) isn't part of it: a whole reply is one entry.

/** A message's attached images, by ChatImage.id (the image data isn't sent back). */
export type ChatImageRef = { id: string };

/** - balance: the model provider says there is no credit left. Trying again doesn't help. */
export type TurnErrorCode = "balance";

/** How a turn ended: its result, as the chat shows it. */
export interface TurnEndEntry {
  type: "turn-end";
  turn: number;
  outcome: "succeeded" | "failed" | "interrupted";
  /** Whether the plugins changed. A turn that only answered or asked something changes nothing. */
  changed: boolean;
  error?: string | undefined;
  /** Why the turn failed, when the phone has something better to say about it than `error`. */
  errorCode?: TurnErrorCode | undefined;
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
  | { type: "reset" }
  /** The chat was cleared: a phone shows only what follows, and the next message starts a new agent session. */
  | { type: "cleared" };

/** An entry as it is kept: numbered from 1 in the order it was added, with the time (ms). */
export interface NumberedEntry {
  seq: number;
  at: number;
  entry: ChatEntry;
}

/**
 * The conversation so far, sent on connect and after a project switch: the phone builds its chat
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

/** What a command the phone ran printed, for the device that ran it. */
export interface CommandReply {
  t: "command-reply";
  name: string;
  text: string;
}

/**
 * Projects deleted on this host: the phone deletes the app data it keeps for them. Sent when one is
 * deleted and, for phones that weren't connected then, on every connect. It names the deleted ones,
 * not the ones left: the phone may also have data of another host's projects.
 */
export interface ProjectsDeleted {
  t: "projects-deleted";
  ids: string[];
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
  | ProjectsDeleted
  | ChatEvent;

// ---------------- device -> host ----------------

export interface Hello {
  t: "hello";
  v: number;
  deviceId: string;
  fingerprint: Fingerprint;
  have: string[];
  auth: { pairToken: string | undefined } | { mac: string };
  /** What kind of phone this is ("Pixel 9", "iPhone"), to tell phones apart in a list. Optional: older Studios don't send it. */
  name?: string;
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

/** Go to a checkpoint: an id from the `history` message, or ROOT for the empty app. */
export interface Rollback {
  t: "rollback";
  to: string;
}

/** Stop the running agent turn. The turn ends with outcome 'interrupted' and `stopped`. */
export interface Stop {
  t: "stop";
}

/** Start from scratch: remove every plugin from the project. Undo brings them back. */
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

/** Run one of the commands the host offers (welcome.commands): `/project-open 2`. */
export interface RunCommand {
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
  | Rollback
  | Stop
  | Reset
  | Answer
  | RunCommand
  | Pong;

// ---------------- commands ----------------
// Every command a user can type: in the phone's chat bar ("/reset") and in the terminal of
// `shapeshift serve` ("reset" or "/reset"). This is the one list of them: what each is called,
// what it takes, what it does and what to ask before running it. How they are shown (the
// terminal's menu, suggestions above the chat bar) and what runs them belong to each side, which
// takes the commands it can run with bindCommands. The texts are English; the phone translates them.

/** Asked before a command runs; it runs only on yes. */
export interface CommandConfirm {
  question: string;
  detail: string;
  /** The button (or answer) that runs it. */
  yes: string;
}

export interface CommandSpec {
  /** Lower case, typed with or without a leading "/". */
  name: string;
  /** What it does, in one line. */
  summary: string;
  /** What it takes after the name (e.g. "<name>"); a command without it takes nothing. */
  args?: string;
  confirm?: CommandConfirm;
  /** What it acts on: the computer (the phone needs a connection to run it) or the phone. */
  on: "computer" | "phone";
  /** The phone may have the computer run it (`command`). /reset has a message of its own. */
  phone?: boolean;
}

export const COMMANDS = [
  {
    name: "reset",
    summary: "Start from scratch: remove every plugin (undo brings them back)",
    confirm: {
      question: "Start from scratch?",
      detail: "All plugins are removed from the app and the next message starts a new conversation. Undo brings them back.",
      yes: "Reset",
    },
    on: "computer",
  },
  { name: "clear", summary: "Clear the chat and start a new conversation (the plugins stay)", on: "computer", phone: true },
  { name: "pair", summary: "Pair a device (new one-time code)", on: "computer" },
  { name: "project-list", summary: "List the projects (one app each)", on: "computer", phone: true },
  { name: "project-new", args: "<name>", summary: "Make a new, empty project and switch to it", on: "computer", phone: true },
  { name: "project-open", args: "<number|name>", summary: "Switch to a project; the phone switches with it", on: "computer", phone: true },
  { name: "project-rename", args: "<number> <name>", summary: "Rename a project", on: "computer", phone: true },
  {
    name: "project-delete",
    args: "<number|name>",
    summary: "Delete a project, with its app data on your phones",
    confirm: {
      question: "Delete this project?",
      detail: "Its app, history and chat are deleted from your computer, and its app data from your phones. This can’t be undone.",
      yes: "Delete",
    },
    on: "computer",
    phone: true,
  },
  {
    name: "unpair",
    summary: "Forget your computer and delete the app data on this phone",
    confirm: {
      question: "Unpair this phone?",
      detail:
        "It forgets the pairing and deletes the app data on this phone. Your computer keeps the plugins and history; pair again to get them back.",
      yes: "Unpair",
    },
    on: "phone",
  },
  { name: "quit", summary: "Quit", on: "computer" },
] as const satisfies readonly CommandSpec[];

export type CommandName = (typeof COMMANDS)[number]["name"];
/** A command with what runs it on one side. */
export type BoundCommand<Run> = CommandSpec & { name: CommandName; run: Run };

/** The commands one side can run, in the list's order, each with what runs it there. */
export function bindCommands<Run>(runs: Partial<Record<CommandName, Run>>): BoundCommand<Run>[] {
  return COMMANDS.flatMap((c: CommandSpec & { name: CommandName }) => {
    const run = runs[c.name];
    return run ? [{ ...c, run }] : [];
  });
}

/**
 * The command a line calls and the rest of the line, single-spaced ("/project-open 2" ->
 * project-open, "2"). The name is case-insensitive; with `slash` it has to start with "/". Null
 * when the line isn't one of `commands`, or passes something to a command that takes nothing.
 */
export function parseCommand<C extends CommandSpec>(commands: readonly C[], line: string, opts: { slash?: boolean } = {}) {
  const [word = "", ...rest] = line.trim().split(/\s+/);
  if (opts.slash && !word.startsWith("/")) return null;
  const command = commands.find((c) => c.name === word.replace(/^\//, "").toLowerCase());
  const args = rest.join(" ");
  if (!command || (args && !command.args)) return null;
  return { command, args };
}

/** The commands matching a name being typed ("re" -> reset): those starting with it, then those containing it. */
export function matchCommands<C extends CommandSpec>(commands: readonly C[], typed: string): C[] {
  const q = typed.toLowerCase();
  const starts = commands.filter((c) => c.name.startsWith(q));
  return [...starts, ...commands.filter((c) => !starts.includes(c) && c.name.includes(q))];
}
