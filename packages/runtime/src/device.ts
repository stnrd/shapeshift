// The device side of the link to the host (item 2b): replaces Cordis' Node-only loader/HMR. No
// Node APIs: uses the WebSocket React Native provides and pure-JS SHA-256/HMAC, so it runs on
// Hermes. The messages are in @shapeshift/protocol.
import { hmac } from '@noble/hashes/hmac.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';
import {
  PROTOCOL,
  type ChatEvent,
  type ChatSnapshot,
  type CommandReply,
  type ChatImage,
  type DeviceMessage,
  type Fingerprint,
  type History,
  type HostMessage,
  type Reject,
  type State,
  type ApplyResult,
  type QuestionValue,
} from '@shapeshift/protocol';
import { BUILTIN_HASH } from './loader';
import type { Loader } from './runtime';

export const contentHash = (code: string) => bytesToHex(sha256(utf8ToBytes(code))).slice(0, 16);
export const sign = (secret: string, msg: string) => bytesToHex(hmac(sha256, utf8ToBytes(secret), utf8ToBytes(msg)));

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((n) => typeof n === 'string') : []);

export type { LinkState } from './link';
import type { LinkState } from './link';

export interface DeviceStatus {
  state: LinkState;
  rejected: Reject | null;
  codeReceived: number;
  codeRejected: number;
  attempts: number;
  /** From the host's welcome: an agent turn is running. False once a connection says otherwise. */
  hostBusy: boolean;
}

/** Persistent key/value store for the link: secret, code cache, committed plugin set. */
export interface DeviceStore {
  get(key: string): Promise<string | null | undefined>;
  set(key: string, value: string): Promise<void>;
}

/** The part of WebSocket the client uses, so tests can pass a scripted socket. */
export interface Socket {
  readyState: number;
  send(data: string): void;
  close(): void;
  onopen?: ((ev: any) => void) | null;
  onmessage: ((ev: { data: any }) => void) | null;
  onclose: ((ev: any) => void) | null;
  onerror: ((ev: any) => void) | null;
}

type Timer = ReturnType<typeof setTimeout>;

export interface DeviceClientOptions {
  /** The runtime's loader (createRuntime().loader). */
  loader: Loader;
  /** WebSocket factory (React Native: url => new WebSocket(url)). */
  connect: (url: string) => Socket | WebSocket;
  store: DeviceStore;
  /** What this Studio binary is: { runtime, rn, hermes, native }. */
  fingerprint: Fingerprint;
  deviceId: string;
  /** What kind of phone this is ("Pixel 9", "iPhone"), sent in `hello`. */
  name?: string;
  /** The phone's language (BCP 47, e.g. "nl-NL"), sent in `hello`. */
  locale?: string;
  url?: string;
  pairToken?: string;
  /** How long a new version must run without render errors before it becomes last-known-good. */
  healthMs?: number;
  /**
   * Plugins this phone never unloads, whatever the host's state says: the Studio's own chrome. The
   * demo host sends its own plugin set (without a studio) and an older host's /reset sends an empty
   * one; neither may leave the user without a way back. A state that leaves one out starts the
   * version in this binary (onKeptMissing) rather than keeping the one it has.
   */
  keep?: readonly string[];
  /**
   * A kept plugin the host's state does not have: start the version this binary carries, so the user
   * sees what that checkpoint really held. Undoing to a project's `init` or to a /reset means a
   * phone that never had a chrome from the host, not the newest one it happens to be running.
   * The Studio passes runtime.restartBuiltin.
   */
  onKeptMissing?: (name: string) => void | Promise<void>;
  /** No message from the host for this long = dead connection, reconnect (the host pings every 10 s). */
  deadMs?: number;
  log?: (msg: string) => void;
  onChat?: (msg: ChatEvent) => void;
  /** The conversation so far: on connect and after a project switch. The chat is built from it, then follows onChat. */
  onChatSnapshot?: (msg: ChatSnapshot) => void;
  /** The names of the commands the host runs for the phone (from its welcome, on every connect); [] from an older host. */
  onCommands?: (names: string[]) => void;
  /** What the host can do that older ones can't (HOST_FEATURES; from its welcome, on every connect); [] from an older host. */
  onFeatures?: (names: string[]) => void;
  /** What a command this phone ran (command()) printed. */
  onCommandReply?: (msg: CommandReply) => void;
  /** The host's checkpoint list; also called at boot with the last one received (kept in the store). */
  onHistory?: (msg: History) => void;
  /** Called on every status change (connecting / connected / disconnected / rejected). */
  onStatus?: (status: DeviceStatus) => void;
  /**
   * The host switched to another project (app), or the app starts with the last one. Called with
   * no plugin loaded, before the plugins of `project` are; the Studio switches the app's data
   * there (runtime.switchApp).
   */
  onProject?: (project: string) => void | Promise<void>;
  /** This project was deleted on the host; it isn't the one that is loaded. The Studio deletes the app's data (runtime.deleteApp). */
  onProjectDeleted?: (project: string) => void | Promise<void>;
  setTimeout?: (fn: () => void, ms: number) => Timer;
  clearTimeout?: (t: Timer) => void;
}

export type DeviceClient = ReturnType<typeof createDeviceClient>;

export function createDeviceClient(o: DeviceClientOptions) {
  const { loader, connect, store, fingerprint, deviceId, name, locale, log = () => {} } = o;
  const healthMs = o.healthMs ?? 1500;
  const keep = new Set(o.keep ?? []);
  const deadMs = o.deadMs ?? 30000;
  const setTimer = o.setTimeout ?? setTimeout;
  const clearTimer = o.clearTimeout ?? clearTimeout;
  let url = o.url;
  let pairToken = o.pairToken;
  let ws: Socket | null = null;
  let secret: string | null = null;
  let stopped = false;
  let backoff = 250;
  let desired: (State & { applied: boolean }) | null = null; // last state message
  let queue: Promise<void> = Promise.resolve();
  const cached = new Set<string>(); // hashes present in the store
  const failed = new Set<string>(); // hashes that crashed on this device: not retried until a new hash arrives
  const status: DeviceStatus = { state: 'idle', rejected: null, codeReceived: 0, codeRejected: 0, attempts: 0, hostBusy: false };
  let gen = 0; // connection generation: events of a replaced socket are ignored
  let retryTimer: Timer | null = null;
  let watchdog: Timer | null = null;
  let lastMsgAt = 0;
  let project: string | null = null; // the project whose plugins are loaded
  const deleted = new Set<string>(); // projects gone from the host, whose data is still here

  const setState = (state: LinkState) => {
    if (status.state === state) return;
    status.state = state;
    if (o.onStatus) {
      try {
        o.onStatus({ ...status });
      } catch (e) {
        log('onStatus failed: ' + e);
      }
    }
  };

  const send = (msg: DeviceMessage) => {
    if (ws && ws.readyState === 1) ws.send(JSON.stringify(msg));
  };

  loader.onEvent = (e) => {
    if ((e.type === 'render-error' || e.type === 'load-failed') && e.hash) failed.add(e.hash);
    send({ t: 'event', ...e });
  };

  let ready: Promise<void> | null = null;
  const ensureInit = () => (ready ??= init());
  async function init() {
    secret = (await store.get('secret')) ?? null;
    for (const h of JSON.parse((await store.get('hashes')) ?? '[]') as string[]) cached.add(h);
  }

  async function putCode(hash: string, code: string) {
    await store.set('code:' + hash, code);
    cached.add(hash);
    await store.set('hashes', JSON.stringify([...cached]));
  }

  // Apply desired state: load changed plugins, unload removed ones. Serialised; stale revs skipped.
  function apply() {
    queue = queue
      .then(async () => {
        const state = desired;
        if (!state || state.applied) return;
        if (Object.values(state.plugins).some((h) => !cached.has(h))) return; // still waiting for code
        state.applied = true;
        const results: Record<string, ApplyResult> = {};
        if (state.project && state.project !== project) {
          // Another app: none of the current plugins belong to it, even ones with the same name.
          for (const name of [...loader.current.keys()]) {
            if (keep.has(name)) continue;
            await loader.unload(name);
            results[name] = { ok: true, unloaded: true };
          }
          // In this order, so an app killed halfway never boots one app's plugins on another's data.
          await store.set('committed', '{}');
          await o.onProject?.(state.project);
          project = state.project;
          await store.set('project', project);
        }
        for (const [name, hash] of Object.entries(state.plugins)) {
          if (loader.current.get(name)?.hash === hash) {
            results[name] = { ok: true, hash, unchanged: true };
            continue;
          }
          if (failed.has(hash)) {
            results[name] = { ok: false, hash, skipped: 'failed-before-on-this-device' };
            continue;
          }
          const code = (await store.get('code:' + hash)) ?? '';
          const r = await loader.load(name, code, hash);
          results[name] = r.ok ? { ok: true, hash } : { ok: false, hash, error: String(r.error) };
          if (r.ok) scheduleCommit(name, hash);
        }
        for (const name of [...loader.current.keys()]) {
          if (name in state.plugins) continue;
          if (!keep.has(name)) {
            await loader.unload(name);
            results[name] = { ok: true, unloaded: true };
            continue;
          }
          // Kept, and this state has no version of it: fall back to the one in the binary. Keeping the
          // loaded one would leave an undo to `init` showing a chrome the project did not have yet.
          if (loader.current.get(name)?.hash === BUILTIN_HASH || !o.onKeptMissing) continue;
          await o.onKeptMissing(name);
          results[name] = { ok: true, hash: BUILTIN_HASH };
        }
        send({ t: 'applied', rev: state.rev, results });
      })
      .catch((e) => log('apply failed: ' + e))
      .then(forgetDeleted);
    return queue;
  }

  // The loaded project's data stays until another one is loaded: its plugins still use it. A phone
  // that stops before that hears it again on its next connect.
  async function forgetDeleted() {
    for (const id of [...deleted]) {
      if (id === project) continue;
      try {
        await o.onProjectDeleted?.(id);
        deleted.delete(id);
      } catch (e) {
        log(`deleting the data of project ${id} failed: ${e}`);
      }
    }
  }

  // Health check: still the current version and no render error after healthMs -> last-known-good.
  function scheduleCommit(name: string, hash: string) {
    setTimer(async () => {
      if (loader.current.get(name)?.hash !== hash || failed.has(hash)) return;
      loader.commit(name);
      const committed = JSON.parse((await store.get('committed')) ?? '{}') as Record<string, string>;
      committed[name] = hash;
      for (const n of Object.keys(committed)) if (!loader.current.has(n)) delete committed[n];
      await store.set('committed', JSON.stringify(committed));
      loader.emit({ type: 'committed', name, hash });
    }, healthMs);
  }

  async function onMessage(msg: HostMessage) {
    switch (msg.t) {
      case 'challenge': {
        // A fresh pairing token wins over a stored secret (re-pairing with another host or project).
        const auth = pairToken ? { pairToken } : secret ? { mac: sign(secret, `hello:${msg.nonce}:${deviceId}`) } : { pairToken };
        send({ t: 'hello', v: PROTOCOL, deviceId, fingerprint, have: [...cached], auth, ...(name && { name }), ...(locale && { locale }) });
        break;
      }
      case 'ping':
        send({ t: 'pong', at: msg.at });
        break;
      case 'reject':
        status.rejected = msg;
        setState('rejected');
        stopped = true; // auth/fingerprint problems need a human; don't hammer the host
        log('rejected by host: ' + JSON.stringify(msg));
        ws?.close();
        break;
      case 'welcome':
        if (msg.secret) {
          secret = msg.secret;
          await store.set('secret', secret);
          pairToken = undefined;
        }
        backoff = 250;
        status.attempts = 0;
        status.hostBusy = msg.busy === true;
        o.onCommands?.(strings(msg.commands));
        o.onFeatures?.(strings(msg.features));
        setState('connected');
        break;
      case 'state': {
        if (desired && msg.rev <= desired.rev && !msg.force) break;
        if (msg.force) for (const h of Object.values(msg.plugins)) failed.delete(h);
        desired = { ...msg, applied: false };
        const missing = [...new Set(Object.values(msg.plugins))].filter((h) => !cached.has(h));
        if (missing.length) send({ t: 'need', hashes: missing });
        else await apply();
        break;
      }
      case 'history':
        o.onHistory?.(msg);
        await store.set('history', JSON.stringify(msg));
        break;
      case 'chat-snapshot':
        o.onChatSnapshot?.(msg);
        break;
      case 'chat':
        o.onChat?.(msg);
        break;
      case 'command-reply':
        o.onCommandReply?.(msg);
        break;
      case 'projects-deleted':
        for (const id of strings(msg.ids)) deleted.add(id);
        await (queue = queue.then(forgetDeleted));
        break;
      case 'code': {
        const okHash = contentHash(msg.code) === msg.hash;
        const okMac = !!secret && sign(secret, 'code:' + msg.hash) === msg.mac;
        if (!okHash || !okMac) {
          status.codeRejected++;
          loader.emit({ type: 'code-rejected', hash: msg.hash, reason: okHash ? 'bad-mac' : 'hash-mismatch' });
          break;
        }
        status.codeReceived++;
        await putCode(msg.hash, msg.code);
        await apply();
        break;
      }
    }
  }

  // Drop the current socket without waiting for its close event (a half-open socket on a dead
  // network can take minutes to report close on iOS).
  function abandon() {
    gen++;
    if (watchdog) {
      clearTimer(watchdog);
      watchdog = null;
    }
    const old = ws;
    ws = null;
    if (old) {
      old.onmessage = old.onclose = old.onerror = old.onopen = null;
      try {
        old.close();
      } catch {}
    }
  }

  function scheduleRetry(delay: number) {
    if (stopped || retryTimer) return;
    retryTimer = setTimer(() => {
      retryTimer = null;
      open();
    }, delay);
  }

  function open() {
    if (stopped) return;
    if (!url) {
      log('no host URL to connect to');
      return;
    }
    abandon();
    const my = gen;
    status.attempts++;
    setState('connecting');
    const socket = connect(url) as Socket;
    ws = socket;
    lastMsgAt = Date.now();
    const check = () => {
      if (my !== gen) return;
      if (Date.now() - lastMsgAt > deadMs) {
        log('no message from host for ' + deadMs + ' ms, reconnecting');
        abandon();
        setState('disconnected');
        scheduleRetry(0);
        return;
      }
      watchdog = setTimer(check, Math.min(5000, deadMs / 3));
    };
    watchdog = setTimer(check, Math.min(5000, deadMs / 3));
    socket.onmessage = (ev) => {
      if (my !== gen) return;
      lastMsgAt = Date.now();
      let msg: HostMessage;
      try {
        msg = JSON.parse(ev.data) as HostMessage;
      } catch {
        return;
      }
      onMessage(msg).catch((e) => log('message failed: ' + e));
    };
    socket.onclose = () => {
      if (my !== gen) return;
      if (watchdog) {
        clearTimer(watchdog);
        watchdog = null;
      }
      if (status.state !== 'rejected') setState('disconnected');
      if (stopped) return;
      scheduleRetry(backoff);
      backoff = Math.min(backoff * 2, 10000);
    };
    socket.onerror = () => {}; // onclose follows
  }

  return {
    status,
    /** App start: run the last committed plugin set from the cache, without waiting for the host. */
    async boot() {
      await ensureInit();
      project = (await store.get('project')) ?? (await store.get('workspace')) ?? null; // 'workspace': before projects were called that
      if (project) await o.onProject?.(project);
      const committed = JSON.parse((await store.get('committed')) ?? '{}') as Record<string, string>;
      for (const [name, hash] of Object.entries(committed)) {
        const code = await store.get('code:' + hash);
        if (code && contentHash(code) === hash) {
          const r = await loader.load(name, code, hash);
          if (r.ok) loader.commit(name);
        }
      }
      // The checkpoint list as the host last sent it, so it shows before the host answers.
      try {
        const history = JSON.parse((await store.get('history')) ?? 'null') as History | null;
        if (history?.t === 'history') o.onHistory?.(history);
      } catch {}
      return Object.keys(committed);
    },
    connect(newUrl?: string, token?: string) {
      if (newUrl) url = newUrl;
      if (token) {
        pairToken = token;
        status.rejected = null;
      }
      stopped = false;
      if (retryTimer) {
        clearTimer(retryTimer);
        retryTimer = null;
      }
      ensureInit().then(open);
    },
    /** App came back to the foreground / network changed: reconnect now instead of after the backoff. */
    wake() {
      if (stopped || status.state === 'rejected') return;
      if (status.state === 'connected' && Date.now() - lastMsgAt < deadMs) return;
      if (retryTimer) {
        clearTimer(retryTimer);
        retryTimer = null;
      }
      backoff = 250;
      ensureInit().then(open);
    },
    close() {
      stopped = true;
      if (retryTimer) {
        clearTimer(retryTimer);
        retryTimer = null;
      }
      if (watchdog) {
        clearTimer(watchdog);
        watchdog = null;
      }
      ws?.close();
    },
    /** A chat message, with images attached (a mockup, a screenshot) if any. */
    chat(text: string, images?: ChatImage[]) {
      send({ t: 'chat', text, ...(images?.length && { images }) });
    },
    undo() {
      send({ t: 'undo' });
    },
    /** Go to a checkpoint (an id from onHistory, or ROOT). Only for a host with the 'rollback' feature. */
    rollback(to: string) {
      send({ t: 'rollback', to });
    },
    /** Stop the running agent turn. */
    stop() {
      send({ t: 'stop' });
    },
    /** Remove every plugin from the project on the computer (undoable). */
    reset() {
      send({ t: 'reset' });
    },
    /** Have the host run one of its commands (onCommands): `/project-open 2` is ('project-open', '2'). */
    command(name: string, args = '') {
      send({ t: 'command', name, args });
    },
    /** Answer the agent's open question (chat event 'question'): field key -> value. */
    answer(id: string, answer: Record<string, QuestionValue>) {
      send({ t: 'answer', id, answer });
    },
    get paired() {
      return !!secret;
    },
    idle: () => queue,
  };
}
