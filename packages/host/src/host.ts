// The host (items 2b + 9): workspace, checkpoints, bundle cache and the device link.
//
// Workspace layout (what the agent edits):
//   plugins/<name>/index.tsx     one plugin per folder
//   shapeshift.json              { fingerprint: { runtime, rn, hermes, native } } this project expects
//   plugins.lock.json            name -> content hash of the compiled plugin (committed)
//   .shapeshift/cache/<hash>.js  compiled code + .map, content-addressed (not committed)
//   .shapeshift/devices.json     paired devices and their secrets (not committed), unless the host
//                                has several workspaces (workspaces.ts): then they are kept outside
//   .shapeshift/attachments/     images attached to chat messages (attachments.ts; not committed)
//
// One workspace is served at a time; switchWorkspace() serves another one over the same link
// (devices stay connected and paired). `state` carries the workspace id, so the phone keeps each
// workspace's data apart and knows a switch from a change.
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
// Chat catch-up: chat messages carry a `seq`; a device that reconnects sends the last seq it saw in
// `hello.chatSeq` and gets what it missed (from an in-memory buffer of the last `chatKeep`).
import { IMAGE_MAX_BYTES, IMAGE_MAX_COUNT, PROTOCOL, ROOT, type CheckpointInfo, type ChatEvent, type History, type DeviceEvent, type Fingerprint, type HostMessage, type PluginSet, type QuestionValue, type State } from '@shapeshift/protocol';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { basename, join } from 'node:path';
import { WebSocketServer, type WebSocket } from 'ws';
import { saveAttachments, type Attachment } from './attachments.ts';
import { compilePlugin, type CompileOptions, type NativeManifest } from './compiler.ts';
import { sign } from './crypto.ts';

const LOCALE = /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8}){0,3}$/;

const TRAILERS = [
  'Shapeshift-Turn',
  'Shapeshift-Session',
  'Shapeshift-Message',
  'Shapeshift-Rollback-To',
  'Shapeshift-Reset',
  'Shapeshift-Base',
  'Shapeshift-Title',
  'Shapeshift-Summary',
] as const;
type TrailerKey = 'turn' | 'session' | 'message' | 'rollback-to' | 'reset' | 'base' | 'title' | 'summary';

/** shapeshift.json */
export interface Project {
  name?: string;
  /** The Studio binary this project's plugins are built and checked for. */
  fingerprint: Fingerprint;
  nativeManifest?: NativeManifest;
}

export interface Checkpoint {
  commit: string;
  subject: string;
  /** Commit time, ms. */
  at: number;
  turn?: string | undefined;
  session?: string | undefined;
  message?: string | undefined;
  'rollback-to'?: string | undefined;
  /** Set on a reset commit. */
  reset?: string | undefined;
  /** HEAD when the turn started (shared by its fix rounds). */
  base?: string | undefined;
  title?: string | undefined;
  summary?: string | undefined;
}

/** The checkpoint list for the phone, plus the commit undo restores. */
export interface HistoryResult extends Omit<History, 't'> {
  /** The commit `undo` rolls back to; null when there is nothing to undo. */
  undoCommit: string | null;
}

export type CompileResult =
  | { ok: true; hash: string; bytes: number; imports: { shared: string[]; native: string[]; bundled: string[] } }
  | { ok: false; errors: string[]; held?: boolean };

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
  | { deviceId: string; at: number; t: 'code-sent'; hash: string; bytes: number };

export interface HostOptions {
  dir: string;
  /** The workspace's id, sent to the phone with every state. Default: the folder's name. */
  workspace?: string;
  /** Where pairings are kept. Default: <dir>/.shapeshift/devices.json. */
  devicesFile?: string;
  port?: number;
  bind?: string;
  /** The address the phone uses, put in the pairing code. */
  publicUrl?: string | undefined;
  heartbeatMs?: number;
  chatKeep?: number;
  compileOpts?: CompileOptions;
  /** Reject a device whose Studio build differs from the project's (default). Off: only log it. */
  checkFingerprint?: boolean;
  log?: (msg: string) => void;
}

interface Device {
  secret: string;
  pairedAt: string;
}

export type Host = Awaited<ReturnType<typeof createHost>>;

export async function createHost({
  dir: firstDir,
  workspace: firstWorkspace,
  devicesFile = join(firstDir, '.shapeshift', 'devices.json'),
  port = 0,
  bind = '127.0.0.1',
  publicUrl,
  heartbeatMs = 10000,
  chatKeep = 500,
  compileOpts = {},
  checkFingerprint = true,
  log = () => {},
}: HostOptions) {
  // The workspace being served; switchWorkspace() replaces all four.
  let dir = firstDir;
  let workspace = firstWorkspace ?? basename(firstDir);
  let cacheDir = '';
  let project: Project = { fingerprint: {} };
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=Shapeshift', '-c', 'user.email=shapeshift@localhost', ...args], { cwd: dir, encoding: 'utf8' }).trim();
  function openWorkspace() {
    cacheDir = join(dir, '.shapeshift', 'cache');
    mkdirSync(cacheDir, { recursive: true });
    if (!existsSync(join(dir, '.git'))) {
      git('init', '-q', '-b', 'main');
      writeFileSync(join(dir, '.gitignore'), '.shapeshift/\nnode_modules/\n.opencode/\n');
      if (!existsSync(join(dir, 'plugins.lock.json'))) writeFileSync(join(dir, 'plugins.lock.json'), '{}\n');
      git('add', '-A');
      git('commit', '-q', '-m', 'init');
    }
    project = JSON.parse(readFileSync(join(dir, 'shapeshift.json'), 'utf8')) as Project;
    locks.clear();
  }
  const locks = new Map<string, string>(); // commit -> its plugins.lock.json (commits don't change)
  openWorkspace();
  mkdirSync(join(devicesFile, '..'), { recursive: true });
  const devices: Record<string, Device> = existsSync(devicesFile) ? JSON.parse(readFileSync(devicesFile, 'utf8')) : {};
  const pairTokens = new Set<string>();
  const sessions = new Map<string, WebSocket>(); // deviceId -> socket
  const listeners = new Set<(e: HostEvent) => void>();
  const stats = { compiles: 0, codeSent: 0, codeBytes: 0 };
  const chatLog: (ChatEvent & { seq: number })[] = [];
  let chatSeq = Date.now(); // monotonic across host restarts
  const deviceLog: HostEvent[] = []; // feed for the agent's "get errors / get logs" tool (item 15)
  let rev = Date.now(); // monotonic across host restarts, so devices never ignore a restarted host's state

  const send = (ws: WebSocket, msg: HostMessage) => ws.send(JSON.stringify(msg));
  const emit = (e: HostEvent) => {
    for (const fn of listeners) fn(e);
  };
  const readLock = () => JSON.parse(readFileSync(join(dir, 'plugins.lock.json'), 'utf8')) as PluginSet;
  const pluginNames = () =>
    existsSync(join(dir, 'plugins'))
      ? readdirSync(join(dir, 'plugins'), { withFileTypes: true })
          .filter((d) => d.isDirectory())
          .map((d) => d.name)
          .sort()
      : [];
  const entryOf = (name: string) => ['index.tsx', 'index.ts', 'index.jsx', 'index.js'].map((f) => join(dir, 'plugins', name, f)).find(existsSync);

  async function compileAll() {
    const results: Record<string, CompileResult> = {};
    for (const name of pluginNames()) {
      const entry = entryOf(name);
      if (!entry) {
        results[name] = { ok: false, errors: [`plugins/${name} has no index.tsx`] };
        continue;
      }
      stats.compiles++;
      try {
        const out = await compilePlugin(entry, { ...compileOpts, nativeManifest: project.nativeManifest ?? {} });
        writeFileSync(join(cacheDir, out.hash + '.js'), out.code);
        if (out.map) writeFileSync(join(cacheDir, out.hash + '.js.map'), out.map);
        results[name] = { ok: true, hash: out.hash, bytes: out.bytes, imports: out.imports };
      } catch (e) {
        const problems = (e as { problems?: { message: string }[] }).problems;
        results[name] = { ok: false, errors: problems ? problems.map((p) => p.message) : [String((e as Error).message)] };
      }
    }
    return results;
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

  const stateMessage = (extra: Partial<State> = {}): State => ({ t: 'state', rev, workspace, checkpoint: git('rev-parse', 'HEAD'), plugins: readLock(), ...extra });

  const lockAt = (commit: string | undefined) => {
    if (!commit) return '{}';
    let lock = locks.get(commit);
    if (lock === undefined) {
      try {
        lock = JSON.stringify(Object.entries(JSON.parse(git('show', `${commit}:plugins.lock.json`)) as PluginSet).sort());
      } catch {
        lock = '[]';
      }
      locks.set(commit, lock);
    }
    return lock;
  };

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
    /** The workspace being served. */
    get dir() {
      return dir;
    },
    get workspace() {
      return workspace;
    },
    /** shapeshift.json of the workspace, as read when it was opened. */
    get project() {
      return project;
    },
    stats,
    deviceLog,
    devices,
    on(fn: (e: HostEvent) => void) {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
    /** Set by the chat bridge (chat.ts). */
    onChat: null as ((deviceId: string, text: string, images: Attachment[]) => void) | null,
    /** Set by the chat bridge while an agent turn or undo runs; sent to devices on connect. */
    busy: false,
    onUndo: null as ((deviceId: string) => void) | null,
    /** Set by the chat bridge: the phone asked to stop the running agent turn. */
    onStop: null as ((deviceId: string) => void) | null,
    /** Set by the chat bridge: the phone asked to start from scratch (/reset). */
    onReset: null as ((deviceId: string) => void) | null,
    /** Set by the chat bridge: the user answered the agent's question. */
    onAnswer: null as ((deviceId: string, id: string, answer: Record<string, QuestionValue>) => void) | null,
    connected: () => [...sessions.keys()],
    /** The language of the phone that connected last (BCP 47, e.g. "nl-NL"); null if it didn't say. */
    locale: null as string | null,
    get port() {
      return address().port;
    },

    /**
     * Message to every connected device (chat events for the chat sheet). Chat messages are
     * numbered and kept, so a device that reconnects can catch up.
     */
    broadcast(msg: HostMessage) {
      if (msg.t === 'chat') {
        const numbered = { ...msg, seq: ++chatSeq };
        chatLog.push(numbered);
        if (chatLog.length > chatKeep) chatLog.splice(0, chatLog.length - chatKeep);
        msg = numbered;
      }
      for (const ws of sessions.values()) send(ws, msg);
    },

    /** One-time pairing token, shown to the user as a QR code together with the URL. */
    pairing() {
      const token = randomBytes(16).toString('hex');
      pairTokens.add(token);
      return { url: publicUrl ?? `ws://${bind === '0.0.0.0' || bind === '::' ? '127.0.0.1' : bind}:${address().port}`, token };
    },

    /**
     * End of an agent turn: compile, update the lock for plugins that compiled, commit, push.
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
      hold = {},
      base,
      title,
      summary,
    }: {
      prompt?: string;
      turn?: number;
      session?: string;
      message?: string | undefined;
      hold?: Record<string, string[]>;
      /** HEAD when the turn started (host.head()); its fix rounds pass the same one. */
      base?: string;
      title?: string;
      summary?: string;
    } = {}): Promise<CheckpointResult> {
      const results = await compileAll();
      for (const [name, errs] of Object.entries(hold)) if (results[name]?.ok) results[name] = { ok: false, errors: errs, held: true };
      const lock = readLock();
      for (const [name, r] of Object.entries(results)) if (r.ok) lock[name] = r.hash;
      for (const name of Object.keys(lock)) if (!pluginNames().includes(name)) delete lock[name];
      writeFileSync(join(dir, 'plugins.lock.json'), JSON.stringify(lock, null, 2) + '\n');
      const sha = commit(`turn ${turn ?? '?'}: ${prompt.split('\n')[0]!.slice(0, 72)}`, {
        'Shapeshift-Turn': turn,
        'Shapeshift-Session': session,
        'Shapeshift-Message': message,
        'Shapeshift-Base': base,
        'Shapeshift-Title': title,
        'Shapeshift-Summary': summary,
      });
      pushState();
      const errors: Record<string, string[]> = {};
      for (const [n, r] of Object.entries(results)) if (!r.ok) errors[n] = r.errors;
      return { commit: sha, lock, errors };
    },

    /** The current commit. */
    head: () => git('rev-parse', 'HEAD'),

    /** Newest first. */
    checkpoints(): Checkpoint[] {
      const fmt = ['%H', '%s', '%ct', ...TRAILERS.map((k) => `%(trailers:key=${k},valueonly,separator=%x2C)`)].join('%x1f') + '%x1e';
      return git('log', `--format=${fmt}`)
        .split('\x1e')
        .map((s) => s.trim())
        .filter(Boolean)
        .map((line) => {
          const [commit = '', subject = '', at = '0', ...t] = line.split('\x1f');
          const cp: Checkpoint = { commit, subject, at: Number(at) * 1000 };
          TRAILERS.forEach((k, i) => {
            const key = k.replace('Shapeshift-', '').toLowerCase() as TrailerKey;
            cp[key] = t[i]?.trim() || undefined;
          });
          return cp;
        });
    },

    /**
     * The checkpoint list, from git. Walks the log oldest first, tracking which entry the app is on
     * after each commit:
     * - a turn's commits (its fix rounds, grouped by Shapeshift-Base) make one entry, if together
     *   they changed the lock; a turn that only asked or answered something makes none
     * - a rollback puts the app where it was after the target commit; a reset on the empty app
     * - a new entry made while the app is on an older one marks the ones after it as skipped
     * Undo after a turn goes back to where that turn started; after a rollback or reset it undoes
     * that (redo).
     */
    history(): HistoryResult {
      const cps = host.checkpoints().reverse();
      const entries: CheckpointInfo[] = [];
      const pos = new Map<string, number>(); // commit -> entry index the app was on after it (-1 = empty app)
      const undoOf = new Map<string, string | null>(); // commit -> the commit undo restores
      let current = -1;
      let group: { key: string; start: string | undefined; startPos: number; entry: number | null } | null = null;
      cps.forEach((c, i) => {
        const prev = cps[i - 1]?.commit;
        if (c['rollback-to'] || c.reset) {
          current = c.reset ? -1 : (pos.get(c['rollback-to']!) ?? current);
          if (current >= 0) delete entries[current]!.skipped;
          undoOf.set(c.commit, prev ?? null);
          group = null;
        } else if (c.turn) {
          // Old checkpoints have no Base: consecutive commits of the same turn number are one turn.
          const key = c.base ?? (group && !group.key.startsWith('base:') && cps[i - 1]?.turn === c.turn ? group.key : 'turn:' + c.commit);
          const k = c.base ? 'base:' + key : key;
          if (group?.key !== k) group = { key: k, start: prev, startPos: current, entry: null };
          const changed = lockAt(c.commit) !== lockAt(group.start);
          if (changed) {
            if (group.entry === null) {
              for (let j = current + 1; j < entries.length; j++) entries[j]!.skipped = true;
              group.entry = entries.push({ id: c.commit, title: '', at: c.at }) - 1;
            }
            const title = c.title ?? c.subject.replace(/^turn [^:]*: /, '').replace(/ \(fix \d+\)$/, '');
            entries[group.entry] = { ...entries[group.entry]!, id: c.commit, title, at: c.at, ...(c.summary && { summary: c.summary }) };
            current = group.entry;
            undoOf.set(c.commit, group.start ?? null);
          } else {
            if (group.entry !== null && group.entry === entries.length - 1) {
              // A fix round undid the turn's change after all.
              entries.pop();
              group.entry = null;
              current = group.startPos;
            }
            undoOf.set(c.commit, prev ? (undoOf.get(prev) ?? null) : null);
          }
        } else {
          undoOf.set(c.commit, null); // init
        }
        pos.set(c.commit, current);
      });
      const idAt = (n: number | undefined) => (n === undefined || n < 0 ? ROOT : entries[n]!.id);
      const head = cps.at(-1)?.commit;
      const undoCommit = head ? (undoOf.get(head) ?? null) : null;
      return { checkpoints: entries, current: idAt(current), undo: undoCommit ? idAt(pos.get(undoCommit)) : null, undoCommit };
    },

    /**
     * Restore the workspace to checkpoint `target` as a new commit and push that state. Returns the
     * conversation pointer of the target so the chat bridge can resume or fork the agent session at
     * the same point (item 10).
     */
    async rollback(target: string): Promise<RollbackResult> {
      const cp = host.checkpoints().find((c) => c.commit.startsWith(target));
      if (!cp) throw new Error('unknown checkpoint ' + target);
      git('restore', `--source=${cp.commit}`, '--staged', '--worktree', ':/');
      const lock = readLock();
      const missing = Object.values(lock).filter((h) => !existsSync(join(cacheDir, h + '.js')));
      if (missing.length) await compileAll(); // cache was cleared: rebuild from the restored sources
      const sha = commit(`rollback to ${cp.commit.slice(0, 8)}: ${cp.subject}`, {
        'Shapeshift-Rollback-To': cp.commit,
        'Shapeshift-Session': cp.session,
        'Shapeshift-Message': cp.message,
      });
      pushState({ force: true }); // force: also retry versions the device marked as failed
      return { commit: sha, lock, conversation: { session: cp.session, message: cp.message, turn: cp.turn } };
    },

    /**
     * Start from scratch: remove every plugin, empty the lock, commit and push (devices unload all
     * plugins). Pairings, the cache and git history are kept, so the reset itself can be undone
     * like any other checkpoint.
     */
    reset(): { commit: string } {
      rmSync(join(dir, 'plugins'), { recursive: true, force: true });
      mkdirSync(join(dir, 'plugins'), { recursive: true });
      writeFileSync(join(dir, 'plugins.lock.json'), '{}\n');
      const sha = commit('reset: start from scratch', { 'Shapeshift-Reset': 'true' });
      pushState({ force: true });
      return { commit: sha };
    },

    /**
     * Serve another workspace (an existing folder with shapeshift.json; a git repo is made if it
     * has none). Devices stay connected: they get its plugins (a forced state, with its id, so the
     * phone unloads the old app and switches to the new app's data) and its checkpoint list. Not
     * while an agent turn or undo runs. The chat bridge belongs to one workspace: make a new one.
     */
    switchWorkspace(next: { dir: string; workspace: string }) {
      if (host.busy) throw new Error('an agent turn is running; wait for it or stop it first');
      const prev = { dir, workspace };
      ({ dir, workspace } = next);
      try {
        openWorkspace();
      } catch (e) {
        ({ dir, workspace } = prev); // still serving the old one
        openWorkspace();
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
      for (const ws of sessions.values()) ws.terminate();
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
    lastSeen.set(ws, Date.now());
    const reject = (reason: string, extra: Record<string, unknown> = {}) => {
      log(`device rejected (${reason}) from ${req.socket.remoteAddress}${Object.keys(extra).length ? ' ' + JSON.stringify(extra) : ''}`);
      send(ws, { t: 'reject', reason, ...extra });
      ws.close();
    };
    send(ws, { t: 'challenge', nonce, hostId: project.name ?? 'shapeshift' });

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
        if (msg.v !== PROTOCOL) return reject('protocol', { supported: [PROTOCOL] });
        const id = String(msg.deviceId);
        const pairing = typeof msg.auth?.pairToken === 'string' && pairTokens.has(msg.auth.pairToken);
        if (!pairing && !(devices[id] && msg.auth?.mac === sign(devices[id].secret, `hello:${nonce}:${id}`))) return reject('auth');
        // Item 6: the Studio binary must be the one this project was built against.
        const want = project.fingerprint;
        const diff = Object.keys(want).filter((k) => want[k] !== msg.fingerprint?.[k]);
        if (diff.length && checkFingerprint) return reject('fingerprint', { fields: diff, expected: want, got: msg.fingerprint });
        if (diff.length) log(`device ${id}: different Studio build (${diff.join(', ')}), accepted anyway: ${JSON.stringify(msg.fingerprint)}`);
        // Only now store the pairing: a phone rejected above keeps its old secret (and its pairing).
        let newSecret: string | undefined;
        if (pairing) {
          pairTokens.delete(msg.auth.pairToken);
          newSecret = randomBytes(32).toString('hex');
          devices[id] = { secret: newSecret, pairedAt: new Date().toISOString() };
          writeFileSync(devicesFile, JSON.stringify(devices, null, 2));
        }
        deviceId = id;
        // Goes into the agent's prompt, so only a well-formed language tag is accepted.
        if (typeof msg.locale === 'string' && LOCALE.test(msg.locale)) host.locale = msg.locale;
        sessions.get(deviceId)?.terminate();
        sessions.set(deviceId, ws);
        send(ws, { t: 'welcome', busy: host.busy, ...(newSecret && { secret: newSecret }) });
        send(ws, stateMessage());
        send(ws, historyMessage());
        const since = typeof msg.chatSeq === 'number' ? msg.chatSeq : 0;
        for (const m of chatLog) if (m.seq > since) send(ws, m);
        log(`device ${deviceId} ${newSecret ? 'paired' : 'connected'} from ${req.socket.remoteAddress}`);
        return;
      }
      if (!deviceId) return reject('auth');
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
        host.onChat?.(deviceId, String(msg.text ?? ''), saved);
      } else if (msg.t === 'answer' && typeof msg.id === 'string' && msg.answer && typeof msg.answer === 'object') {
        host.onAnswer?.(deviceId, msg.id, msg.answer);
      } else if (msg.t === 'undo') {
        host.onUndo?.(deviceId);
      } else if (msg.t === 'stop') {
        host.onStop?.(deviceId);
      } else if (msg.t === 'reset') {
        host.onReset?.(deviceId);
      } else if (msg.t === 'applied' || msg.t === 'event') {
        const entry = { deviceId, at: Date.now(), ...msg } as HostEvent;
        deviceLog.push(entry);
        emit(entry);
      }
    });
    ws.on('close', () => {
      lastSeen.delete(ws);
      if (deviceId && sessions.get(deviceId) === ws) {
        sessions.delete(deviceId);
        log(`device ${deviceId} disconnected`);
      }
    });
  });

  return host;
}
