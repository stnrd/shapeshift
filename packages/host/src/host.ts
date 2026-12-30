// The host (items 2b + 9): project, checkpoints, bundle cache and the device link.
//
// Project layout (what the agent edits):
//   plugins/<name>/index.tsx     one plugin per folder
//   shapeshift.json              { fingerprint: { runtime, rn, hermes, native } } this project expects
//   plugins.lock.json            name -> content hash of the compiled plugin (committed)
//   plugins.sources.json         name -> git tree of plugins/<name>/ for that version (committed)
//   .shapeshift/cache/<hash>.js  compiled code + .map, content-addressed (not committed)
//   .shapeshift/devices.json     paired devices and their secrets (not committed), unless the host
//                                has several projects (projects.ts): then they are kept outside
//   .shapeshift/attachments/     images attached to chat messages (attachments.ts; not committed)
//
// One project is served at a time; switchProject() serves another one over the same link
// (devices stay connected and paired). `state` carries the project id, so the phone keeps each
// project's data apart and knows a switch from a change.
//
// Checkpoint = one git commit per agent turn (and per fix round), with trailers that tie it to the
// conversation: Shapeshift-Turn, Shapeshift-Session (harness:sessionId), Shapeshift-Message (last
// message id), Shapeshift-Base (HEAD when the turn started: its fix rounds share it, and undo goes
// back to it) and Shapeshift-Title / -Summary (what the change did, for the phone's list).
// Rollback = a new commit restoring an older tree (history is kept; "redo" is a rollback forward).
//
// git is the only record of checkpoints: history() turns the log into the list the phone shows
// (one entry per turn that changed the plugins, which one the app is on, where undo goes) and the
// host sends it on connect and after every change.
//
// Heartbeat: the host pings every `heartbeatMs`; a device that sends nothing for 3 intervals is
// dropped (its socket may be half-open after a network change). The device runs the mirror check.
// Chat: the host keeps no chat itself. On connect a device gets the chat bridge's snapshot (the
// stored conversation, plus the running turn), then the chat events as they happen.
import type { AppIdentity } from '@shapeshift/export';
import { HOST_FEATURES, IMAGE_MAX_BYTES, IMAGE_MAX_COUNT, PROTOCOL, STUDIO_PLUGIN, isStudioPlugin, olderSide, type ChatSnapshot, type History, type DeviceEvent, type Fingerprint, type HostMessage, type PluginSet, type QuestionValue, type State } from '@shapeshift/protocol';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { basename, join, sep } from 'node:path';
import { WebSocketServer, type WebSocket } from 'ws';
import { saveAttachments, type Attachment } from './attachments.ts';
import { readCheckpoints, readHistory } from './checkpoints.ts';
import type { Checkpoint, HistoryResult } from './history.ts';
import { LOCK_FILE, readPluginSet, readPluginSources, writePluginSet, writePluginSources } from './plugin-set.ts';
import { restoreStudioSeed } from './studio-seed.ts';
import { createEngine, type Build, type Engine, type NativeManifest } from '@shapeshift/engine';
import { reactNative } from '@shapeshift/target-react-native';
import { sign } from './crypto.ts';

const LOCALE = /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8}){0,3}$/;

/** How long a pairing code works: long enough to walk to the phone, too short to be found later. */
export const PAIRING_MS = 5 * 60_000;

/** What a phone calls itself, for a list of phones: one short line, or undefined. */
function phoneName(name: unknown) {
  if (typeof name !== 'string') return undefined;
  return name.replace(/[\p{C}\s]+/gu, ' ').trim().slice(0, 40).trim() || undefined;
}

/** shapeshift.json */
export interface ProjectConfig {
  name?: string;
  /** The Studio binary this project's plugins are built and checked for. */
  fingerprint: Fingerprint;
  nativeManifest?: NativeManifest;
  /** Who the exported app is (shapeshift export). */
  app?: Partial<AppIdentity>;
}

export interface CheckpointResult {
  commit: string;
  lock: PluginSet;
  /** Plugin -> problems, for plugins that did not compile or were held back. */
  errors: Record<string, string[]>;
}

export interface RollbackResult {
  commit: string;
  lock: PluginSet;
  /** Where the agent's conversation was at the target, so the chat bridge can fork the session there. */
  conversation: { session?: string | undefined; message?: string | undefined; turn?: string | undefined };
}

/** What the host reports to listeners: device messages, plus code it sent. */
export type HostEvent =
  | ({ deviceId: string; at: number } & DeviceEvent)
  | ({ deviceId: string; at: number } & { t: 'applied'; rev: number; results: Record<string, { ok: boolean; unchanged?: boolean }> })
  | { deviceId: string; at: number; t: 'code-sent'; hash: string; bytes: number }
  /** The list of phones changed: one paired, connected, disconnected or was removed. */
  | { deviceId: string; at: number; t: 'phone' };

/** A paired phone. Times in ms. */
export interface Phone {
  id: string;
  /** What kind of phone it says it is ("Pixel 9", "iPhone"); null for an older Studio. */
  name: string | null;
  pairedAt: number;
  /** When it was last connected (now, if it is); null when that isn't known. */
  seenAt: number | null;
  connected: boolean;
}

export interface HostOptions {
  dir: string;
  /** The project's id, sent to the phone with every state. Default: the folder's name. */
  project?: string;
  /** Where pairings are kept. Default: <dir>/.shapeshift/devices.json. */
  devicesFile?: string;
  port?: number;
  bind?: string;
  /** The address the phone uses, put in the pairing code. */
  publicUrl?: string | undefined;
  heartbeatMs?: number;
  /** How long a pairing code works. */
  pairingMs?: number;
  /** Compiles the plugins. Default: a new one. */
  engine?: Engine;
  /** Reject a device whose Studio build differs from the project's (default). Off: only log it. */
  checkFingerprint?: boolean;
  /** Other Studio builds to accept besides the project's. */
  olderBuilds?: readonly Fingerprint[];
  log?: (msg: string) => void;
}

interface Device {
  secret: string;
  pairedAt: string;
  seenAt?: string;
  name?: string;
}

export type Host = Awaited<ReturnType<typeof createHost>>;

export async function createHost({
  dir: firstDir,
  project: firstProject,
  devicesFile = join(firstDir, '.shapeshift', 'devices.json'),
  port = 0,
  bind = '127.0.0.1',
  publicUrl,
  heartbeatMs = 10000,
  pairingMs = PAIRING_MS,
  engine = createEngine({ target: reactNative }),
  checkFingerprint = true,
  olderBuilds = [],
  log = () => {},
}: HostOptions) {
  // The project being served; switchProject() replaces all four.
  let dir = firstDir;
  let project = firstProject ?? basename(firstDir);
  let cacheDir = '';
  let config: ProjectConfig = { fingerprint: {} };
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=Shapeshift', '-c', 'user.email=shapeshift@localhost', ...args], { cwd: dir, encoding: 'utf8' }).trim();
  function openProject() {
    cacheDir = join(dir, '.shapeshift', 'cache');
    mkdirSync(cacheDir, { recursive: true });
    if (!existsSync(join(dir, '.git'))) {
      git('init', '-q', '-b', 'main');
      writeFileSync(join(dir, '.gitignore'), '.shapeshift/\nnode_modules/\n.opencode/\n');
      if (!existsSync(join(dir, LOCK_FILE))) writePluginSet(dir, {});
      writePluginSources(dir, readPluginSources(dir));
      git('add', '-A');
      git('commit', '-q', '-m', 'init');
    }
    config = JSON.parse(readFileSync(join(dir, 'shapeshift.json'), 'utf8')) as ProjectConfig;
    locks.clear();
  }
  const locks = new Map<string, string>(); // for readHistory()
  openProject();
  mkdirSync(join(devicesFile, '..'), { recursive: true });
  const devices: Record<string, Device> = existsSync(devicesFile) ? JSON.parse(readFileSync(devicesFile, 'utf8')) : {};
  // Own keys only: the id comes from the phone, and "constructor" is on every object.
  const deviceOf = (id: string): Device | undefined => (Object.hasOwn(devices, id) ? devices[id] : undefined);
  const saveDevices = () => writeFileSync(devicesFile, JSON.stringify(devices, null, 2));
  function seen(id: string) {
    const device = deviceOf(id);
    if (device) device.seenAt = new Date().toISOString();
  }
  const pairTokens = new Map<string, number>(); // token -> when it stops working
  function redeemable(token: unknown) {
    const until = typeof token === 'string' ? pairTokens.get(token) : undefined;
    return until !== undefined && Date.now() < until;
  }
  const sessions = new Map<string, WebSocket>(); // deviceId -> socket
  const listeners = new Set<(e: HostEvent) => void>();
  const stats = { compiles: 0, codeSent: 0, codeBytes: 0 };
  let rev = Date.now(); // monotonic across host restarts, so devices never ignore a restarted host's state

  const send = (ws: WebSocket, msg: HostMessage) => ws.send(JSON.stringify(msg));
  const emit = (e: HostEvent) => {
    for (const fn of listeners) fn(e);
  };
  const readLock = () => readPluginSet(dir);
  /** Keep the compiled code, for phones that need it (`need`) and for rollbacks. */
  function store(built: Build) {
    for (const p of Object.values(built.plugins)) {
      if (!p.ok) continue;
      writeFileSync(join(cacheDir, p.hash + '.js'), p.code);
      if (p.map) writeFileSync(join(cacheDir, p.hash + '.js.map'), p.map);
    }
  }
  /** Compile the plugins without checking them. */
  function compileAll() {
    stats.compiles++;
    return engine.build({ dir, nativeManifest: config.nativeManifest ?? {}, check: false });
  }

  function commit(subject: string, trailers: Record<string, string | number | undefined>) {
    const body = Object.entries(trailers)
      .filter(([, v]) => v != null && v !== '')
      .map(([k, v]) => `${k}: ${String(v).replace(/\s+/g, ' ').trim()}`)
      .join('\n');
    git('add', '-A');
    git('commit', '-q', '--allow-empty', '-m', subject, ...(body ? ['-m', body] : []));
    return git('rev-parse', 'HEAD');
  }

  const stateMessage = (extra: Partial<State> = {}): State => ({ t: 'state', rev, project, checkpoint: git('rev-parse', 'HEAD'), plugins: readLock(), ...extra });

  const historyMessage = (): History => {
    const { checkpoints, current, undo } = host.history();
    return { t: 'history', checkpoints, current, undo };
  };

  /** Desired state and the checkpoint list to every connected device. */
  function pushState(extra: Partial<State> = {}) {
    rev = Math.max(rev + 1, Date.now());
    const msg = stateMessage(extra);
    const history = sessions.size ? historyMessage() : null;
    for (const ws of sessions.values()) {
      send(ws, msg);
      send(ws, history!);
    }
    return msg;
  }

  // The largest message is a chat message with images (base64 is 4/3 their size), plus room for text.
  const maxPayload = Math.ceil((IMAGE_MAX_COUNT * IMAGE_MAX_BYTES * 4) / 3) + 1024 * 1024;
  const wss = new WebSocketServer({ port, host: bind, maxPayload });
  await new Promise<void>((resolve, reject) => {
    wss.once('listening', resolve);
    wss.once('error', reject);
  });
  const address = () => wss.address() as AddressInfo;

  const host = {
    /** The project being served. */
    get dir() {
      return dir;
    },
    get project() {
      return project;
    },
    /** shapeshift.json of the project, as read when it was opened. */
    get config() {
      return config;
    },
    stats,
    devices,
    on(fn: (e: HostEvent) => void) {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
    /** Set by the chat bridge (chat.ts). */
    /** Set by the chat bridge. `locale`: the language of the phone that sent it (BCP 47, e.g. "nl-NL"), if it said. */
    onChat: null as ((deviceId: string, text: string, images: Attachment[], locale: string | null) => void) | null,
    /** Set by the chat bridge: the conversation so far, sent to a device when it connects. */
    chatSnapshot: null as (() => ChatSnapshot) | null,
    /** Set by the chat bridge while an agent turn or undo runs; sent to devices on connect. */
    busy: false,
    onUndo: null as ((deviceId: string) => void) | null,
    /** Set by the chat bridge: the phone asked to go to a checkpoint (an id from history(), or ROOT). */
    onRollback: null as ((deviceId: string, to: string) => void) | null,
    /** Set by the chat bridge: the phone asked to stop the running agent turn. */
    onStop: null as ((deviceId: string) => void) | null,
    /** Set by the chat bridge: the phone asked to start from scratch (/reset). */
    onReset: null as ((deviceId: string) => void) | null,
    /** Set by the CLI: the names of the commands it runs for a phone (sent in welcome), and what runs them. */
    commands: [] as string[],
    /** Set by startHost(): ids of deleted projects, sent to a phone when it connects so it deletes their data. */
    deletedProjects: [] as readonly string[],
    /** `reply` sends what the command prints to the phone that ran it; it may be called later, or more than once. */
    onCommand: null as ((deviceId: string, name: string, args: string, reply: (text: string) => void) => void) | null,
    /** Set by the chat bridge: the user answered the agent's question. */
    onAnswer: null as ((deviceId: string, id: string, answer: Record<string, QuestionValue>) => void) | null,
    connected: () => [...sessions.keys()],
    get port() {
      return address().port;
    },

    /** Message to every connected device (chat events and snapshots for the chat sheet). */
    broadcast(msg: HostMessage) {
      for (const ws of sessions.values()) send(ws, msg);
    },

    /** The paired phones, in the order they paired. */
    phones: (): Phone[] =>
      Object.entries(devices).map(([id, d]) => {
        const connected = sessions.has(id);
        return { id, name: d.name ?? null, pairedAt: Date.parse(d.pairedAt), seenAt: connected ? Date.now() : d.seenAt ? Date.parse(d.seenAt) : null, connected };
      }),

    /** Forget a phone: cut its connection and refuse it until it pairs again. False if there is no such phone. */
    removePhone(id: string) {
      if (!deviceOf(id)) return false;
      delete devices[id];
      saveDevices();
      const ws = sessions.get(id);
      sessions.delete(id); // first: what it already sent is ignored from here on
      ws?.terminate();
      log(`device ${id} removed`);
      emit({ deviceId: id, at: Date.now(), t: 'phone' });
      return true;
    },

    /** One-time pairing token, shown to the user as a QR code together with the URL. It works for `pairingMs`. */
    pairing() {
      for (const [t, until] of pairTokens) if (Date.now() >= until) pairTokens.delete(t);
      const token = randomBytes(16).toString('hex');
      pairTokens.set(token, Date.now() + pairingMs);
      return { url: publicUrl ?? `ws://${bind === '0.0.0.0' || bind === '::' ? '127.0.0.1' : bind}:${address().port}`, token };
    },

    /**
     * End of an agent turn: compile (or take the `build` that was made and checked), update the lock for plugins that compiled, commit, push.
     * Plugins that fail to compile keep their previous version on the device; the errors go back
     * to the agent.
     *
     * `hold`: { name: [problems] } from the pre-checks. Those plugins are committed (the agent's
     * work is kept in git) but keep their previous hash in the lock, so the phone never gets them.
     */
    async checkpoint({
      prompt = '',
      turn,
      session,
      message,
      build,
      hold = {},
      base,
      title,
      summary,
    }: {
      prompt?: string;
      turn?: number;
      session?: string;
      message?: string | undefined;
      /** The plugins as they are now, already built (chat.ts): what was checked is what the phones get. */
      build?: Build | undefined;
      hold?: Record<string, string[]>;
      /** HEAD when the turn started (host.head()); its fix rounds pass the same one. */
      base?: string;
      title?: string;
      summary?: string;
    } = {}): Promise<CheckpointResult> {
      const built = build ?? (await compileAll());
      store(built);
      const errors: Record<string, string[]> = {};
      const held = (name: string) => Object.hasOwn(hold, name); // own keys only: a plugin can be named "constructor"
      const lock = readLock();
      const sources = readPluginSources(dir);
      if (existsSync(join(dir, 'plugins'))) git('add', '-A', 'plugins'); // write-tree reads the index
      // Files git ignores (a plugin named "build", with that in the user's global gitignore) run on
      // the phone like any other, so they belong in the checkpoint too.
      const root = join(realpathSync(dir), 'plugins') + sep;
      const compiled = [...new Set(Object.entries(built.plugins).flatMap(([name, p]) => (p.ok && !held(name) ? p.files : [])))].filter((f) => f.startsWith(root));
      if (compiled.length) git('--literal-pathspecs', 'add', '-f', '--', ...compiled.map((f) => join('plugins', f.slice(root.length))));
      for (const [name, p] of Object.entries(built.plugins)) {
        if (!p.ok || held(name)) {
          errors[name] = p.ok ? hold[name]! : p.problems.map((x) => x.message);
          continue;
        }
        lock[name] = p.hash;
        try {
          sources[name] = git('write-tree', `--prefix=plugins/${name}/`);
        } catch {
          delete sources[name]; // only export needs it, and that can do without
        }
      }
      for (const name of Object.keys(lock)) if (!Object.hasOwn(built.plugins, name)) delete lock[name];
      for (const name of Object.keys(sources)) if (!(name in lock)) delete sources[name];
      writePluginSet(dir, lock);
      writePluginSources(dir, sources);
      const sha = commit(`turn ${turn ?? '?'}: ${prompt.split('\n')[0]!.slice(0, 72)}`, {
        'Shapeshift-Turn': turn,
        'Shapeshift-Session': session,
        'Shapeshift-Message': message,
        'Shapeshift-Base': base,
        'Shapeshift-Title': title,
        'Shapeshift-Summary': summary,
      });
      pushState();
      return { commit: sha, lock, errors };
    },

    /** The current commit. */
    head: () => git('rev-parse', 'HEAD'),

    /** Newest first. */
    checkpoints: (): Checkpoint[] => readCheckpoints(dir),

    /** The checkpoint list, from git (rules in history.ts). */
    history: (): HistoryResult => readHistory(dir, locks),

    /**
     * Restore the project to checkpoint `target` as a new commit and push that state. Returns the
     * conversation pointer of the target so the chat bridge can resume or fork the agent session at
     * the same point (item 10).
     */
    async rollback(target: string): Promise<RollbackResult> {
      const cp = host.checkpoints().find((c) => c.commit.startsWith(target));
      if (!cp) throw new Error('unknown checkpoint ' + target);
      const configFile = join(dir, 'shapeshift.json');
      const { app } = JSON.parse(readFileSync(configFile, 'utf8')) as ProjectConfig;
      git('restore', `--source=${cp.commit}`, '--staged', '--worktree', ':/');
      // The exported app's identity isn't part of the app's history: a bundle id and build number
      // that were used in a store stay used.
      if (app) writeFileSync(configFile, JSON.stringify({ ...(JSON.parse(readFileSync(configFile, 'utf8')) as ProjectConfig), app }, null, 2) + '\n');
      const lock = readLock();
      const missing = Object.values(lock).filter((h) => !existsSync(join(cacheDir, h + '.js')));
      if (missing.length) store(await compileAll()); // cache was cleared: rebuild from the restored sources
      const sha = commit(`rollback to ${cp.commit.slice(0, 8)}: ${cp.subject}`, {
        'Shapeshift-Rollback-To': cp.commit,
        'Shapeshift-Session': cp.session,
        'Shapeshift-Message': cp.message,
      });
      pushState({ force: true }); // force: also retry versions the device marked as failed
      return { commit: sha, lock, conversation: { session: cp.session, message: cp.message, turn: cp.turn } };
    },

    /**
     * Start from scratch: remove every plugin, empty the lock, commit and push (devices unload
     * every plugin). The Studio's own plugin stays (plugins/@studio): it draws the phone, and a
     * phone with nothing to draw with is a phone with nothing. Pairings, the cache and git history
     * are kept, so the reset itself can be undone like any other checkpoint.
     */
    reset(): { commit: string } {
      const lock = readLock();
      const sources = readPluginSources(dir);
      const keep = { [STUDIO_PLUGIN]: lock[STUDIO_PLUGIN] ?? '' };
      const keepSources = { [STUDIO_PLUGIN]: sources[STUDIO_PLUGIN] ?? '' };
      for (const name of readdirSync(join(dir, 'plugins'))) {
        if (name === STUDIO_PLUGIN) continue;
        rmSync(join(dir, 'plugins', name), { recursive: true, force: true });
      }
      writePluginSet(dir, keep[STUDIO_PLUGIN] ? keep : {});
      writePluginSources(dir, keepSources[STUDIO_PLUGIN] ? keepSources : {});
      const sha = commit('reset: start from scratch', { 'Shapeshift-Reset': 'true' });
      pushState({ force: true });
      return { commit: sha };
    },

    /**
     * Put the Studio's own plugin back from the seed the host ships (plugins/@studio), as a normal
     * checkpoint: undoable, and the agent may change it again afterwards. For a project whose
     * Studio a change broke, or one that has none (a project from before there was one).
     */
    async restoreStudio(): Promise<{ commit: string }> {
      const hash = await restoreStudioSeed(dir, engine, config.nativeManifest ?? {});
      const sha = commit('studio: restore the built-in Studio', { 'Shapeshift-Studio-Restore': 'true' });
      store(await compileAll());
      pushState({ force: true });
      return { commit: sha };
    },

    /**
     * Serve another project (an existing folder with shapeshift.json; a git repo is made if it
     * has none). Devices stay connected: they get its plugins (a forced state, with its id, so the
     * phone unloads the old app and switches to the new app's data) and its checkpoint list. Not
     * while an agent turn or undo runs. The chat bridge belongs to one project: make a new one.
     */
    switchProject(next: { dir: string; project: string }) {
      if (host.busy) throw new Error('an agent turn is running; wait for it or stop it first');
      const prev = { dir, project };
      ({ dir, project } = next);
      try {
        openProject();
        stateMessage(); // reads its git repo and plugin list: a damaged project throws here, not halfway
      } catch (e) {
        ({ dir, project } = prev); // still serving the old one
        openProject();
        throw e;
      }
      return pushState({ force: true });
    },

    /** Test hook: send a raw message to a device (used to simulate tampering). */
    _send(deviceId: string, msg: HostMessage) {
      const ws = sessions.get(deviceId);
      if (ws) send(ws, msg);
    },

    async close() {
      clearInterval(beat);
      if (sessions.size) {
        for (const id of sessions.keys()) seen(id);
        try {
          saveDevices();
        } catch (e) {
          log('could not save the phones: ' + (e as Error).message);
        }
      }
      const open = [...sessions.values()];
      sessions.clear(); // so their close events don't write anything after this
      for (const ws of open) ws.terminate();
      await new Promise((r) => wss.close(r));
    },
  };

  const lastSeen = new Map<WebSocket, number>(); // socket -> time of its last message
  const beat = setInterval(() => {
    const now = Date.now();
    for (const ws of wss.clients) {
      if (now - (lastSeen.get(ws) ?? now) > 3 * heartbeatMs) {
        log('heartbeat: no answer, dropping connection');
        ws.terminate();
        continue;
      }
      if (ws.readyState === 1) send(ws, { t: 'ping', at: now });
    }
  }, heartbeatMs);
  beat.unref?.();

  wss.on('connection', (ws, req) => {
    const nonce = randomBytes(16).toString('hex');
    let deviceId: string | null = null;
    let locale: string | null = null; // this phone's language, from its hello
    lastSeen.set(ws, Date.now());
    const reject = (reason: string, extra: Record<string, unknown> = {}) => {
      log(`device rejected (${reason}) from ${req.socket.remoteAddress}${Object.keys(extra).length ? ' ' + JSON.stringify(extra) : ''}`);
      send(ws, { t: 'reject', reason, ...extra });
      ws.close();
    };
    send(ws, { t: 'challenge', nonce, hostId: config.name ?? 'shapeshift' });

    ws.on('message', (raw) => {
      lastSeen.set(ws, Date.now());
      // Device messages are untrusted: every field is checked before use.
      let msg: Record<string, any>;
      try {
        msg = JSON.parse(String(raw));
      } catch {
        return;
      }
      if (!msg || typeof msg !== 'object') return;
      if (msg.t === 'pong') return;
      if (msg.t === 'hello') {
        if (msg.v !== PROTOCOL) {
          log(olderSide(msg.v, [PROTOCOL]) === 'host' ? `the phone's app is newer than this host (protocol ${msg.v}, this host speaks ${PROTOCOL}): update Shapeshift on this computer` : `the phone's app is older than this host (protocol ${msg.v ?? 'none'}, this host speaks ${PROTOCOL}): update the app on the phone`);
          return reject('protocol', { supported: [PROTOCOL] });
        }
        const id = String(msg.deviceId);
        const pairing = redeemable(msg.auth?.pairToken);
        const known = deviceOf(id);
        if (!pairing && !(known && msg.auth?.mac === sign(known.secret, `hello:${nonce}:${id}`))) return reject('auth');
        // Item 6: the Studio binary must be the one this project was built against, or an older one
        // that runs the same plugins.
        const want = config.fingerprint;
        const differs = (build: Fingerprint) => Object.keys(build).filter((k) => build[k] !== msg.fingerprint?.[k]);
        const diff = olderBuilds.some((b) => !differs(b).length) ? [] : differs(want);
        if (diff.length && checkFingerprint) return reject('fingerprint', { fields: diff, expected: want, got: msg.fingerprint });
        if (diff.length) log(`device ${id}: different Studio build (${diff.join(', ')}), accepted anyway: ${JSON.stringify(msg.fingerprint)}`);
        // Only now store the pairing: a phone rejected above keeps its old secret (and its pairing).
        let newSecret: string | undefined;
        if (pairing) {
          pairTokens.delete(msg.auth.pairToken);
          newSecret = randomBytes(32).toString('hex');
          devices[id] = { secret: newSecret, pairedAt: new Date().toISOString() };
        }
        const name = phoneName(msg.name);
        if (name) devices[id]!.name = name;
        seen(id);
        saveDevices();
        deviceId = id;
        // Goes into the agent's prompt, so only a well-formed language tag is accepted.
        if (typeof msg.locale === 'string' && LOCALE.test(msg.locale)) locale = msg.locale;
        sessions.get(deviceId)?.terminate();
        sessions.set(deviceId, ws);
        send(ws, { t: 'welcome', busy: host.busy, commands: host.commands, features: [...HOST_FEATURES], ...(newSecret && { secret: newSecret }) });
        send(ws, stateMessage());
        send(ws, historyMessage());
        if (host.deletedProjects.length) send(ws, { t: 'projects-deleted', ids: [...host.deletedProjects] });
        const snapshot = host.chatSnapshot?.();
        if (snapshot) send(ws, snapshot);
        log(`device ${deviceId} ${newSecret ? 'paired' : 'connected'} from ${req.socket.remoteAddress}`);
        emit({ deviceId, at: Date.now(), t: 'phone' });
        return;
      }
      if (!deviceId) return reject('auth');
      if (sessions.get(deviceId) !== ws) return; // removed, or connected again: this socket is being closed
      if (msg.t === 'need' && Array.isArray(msg.hashes)) {
        for (const hash of msg.hashes) {
          if (typeof hash !== 'string' || !/^[0-9a-f]{16}$/.test(hash)) continue; // also keeps paths out
          const file = join(cacheDir, hash + '.js');
          if (!existsSync(file)) continue;
          const code = readFileSync(file, 'utf8');
          const bytes = Buffer.byteLength(code);
          stats.codeSent++;
          stats.codeBytes += bytes;
          send(ws, { t: 'code', hash, code, mac: sign(devices[deviceId]!.secret, 'code:' + hash) });
          emit({ deviceId, at: Date.now(), t: 'code-sent', hash, bytes });
        }
      } else if (msg.t === 'chat') {
        const { saved, problems } = saveAttachments(dir, msg.images);
        for (const message of problems) host.broadcast({ t: 'chat', type: 'error', message });
        if (problems.length) log(`chat images: ${problems.join(' ')}`);
        host.onChat?.(deviceId, String(msg.text ?? ''), saved, locale);
      } else if (msg.t === 'answer' && typeof msg.id === 'string' && msg.answer && typeof msg.answer === 'object') {
        host.onAnswer?.(deviceId, msg.id, msg.answer);
      } else if (msg.t === 'undo') {
        host.onUndo?.(deviceId);
      } else if (msg.t === 'rollback' && typeof msg.to === 'string') {
        host.onRollback?.(deviceId, msg.to);
      } else if (msg.t === 'stop') {
        host.onStop?.(deviceId);
      } else if (msg.t === 'reset') {
        host.onReset?.(deviceId);
      } else if (msg.t === 'command' && host.commands.includes(msg.name)) {
        const name = msg.name;
        host.onCommand?.(deviceId, name, String(msg.args ?? '').trim(), (text) => send(ws, { t: 'command-reply', name, text }));
      } else if (msg.t === 'applied' || msg.t === 'event') {
        const entry = { deviceId, at: Date.now(), ...msg } as HostEvent;
        emit(entry);
      }
    });
    ws.on('close', () => {
      lastSeen.delete(ws);
      if (deviceId && sessions.get(deviceId) === ws) {
        sessions.delete(deviceId);
        log(`device ${deviceId} disconnected`);
        seen(deviceId);
        saveDevices();
        emit({ deviceId, at: Date.now(), t: 'phone' });
      }
    });
  });

  return host;
}
