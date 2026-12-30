// The device link, as one cordis service on the runtime's root: `ctx.host`. It owns the runtime's
// device client, the pairing, the protocol and this phone's own settings. It has no UI: what a chat
// event means for the screen is the Studio plugin's business: the Studio is a plugin like any
// other (packages/host/studio-seed/plugins/@studio), drawn over what the kernel keeps.
//
//   createHostLink()  makes the runtime, registers `host`, nothing else (the shell boots it)
//   startStudio()     the boot sequence: device id, cached plugin set, then the host's state
//
// Everything the link knows is in one HostState object: `useHost()` re-renders when it changes, and
// every change is announced as 'host/state' so a plugin can react without React.
import React from 'react';
import * as jsxRuntime from 'react/jsx-runtime';
import * as ReactNative from 'react-native';
import * as cordis from 'cordis';
import { createDeviceClient, createRuntime, type ChatImage, type ChatSnapshot, type DeviceClient, type DeviceStatus, type History, type HostEvents, type HostService, type HostState, type QuestionValue, type Runtime } from '@shapeshift/runtime';
import { STUDIO_FINGERPRINT } from '@shapeshift/target-react-native/native';
import { connectDemo, DEMO_TOKEN, DEMO_URL, demoOpening, isDemoUrl, setDemoTexts } from '../demo';
import { deviceLocale } from '../platform/locale';
import { nativeModules } from '../platform/native';
import { dataBackend, deviceStore, resetEverything } from '../platform/storage';

declare module 'cordis' {
  interface Context {
    /** The link to the computer: see ./service.ts. Plugins get it as `ctx.host`. */
    host: HostService;
  }
}

/** Where a Studio on this computer listens unless it says otherwise. */
export const DEFAULT_URL = 'ws://localhost:8787';

/** Device store key: '1' once the user allowed messages to go to the AI agent. /unpair clears it. */
const AI_CONSENT_KEY = 'aiConsent';

// One runtime and one device client per app process. Metro's Fast Refresh re-runs this module when
// it (or something it imports) is edited; without this the reload made a second runtime (empty, so
// the Change button vanished) and a second client with the same device id, and the host dropping
// whichever connected first made the two reconnect forever.
const hot = ((globalThis as any).__shapeshiftStudio ??= {}) as {
  runtime?: Runtime;
  client?: DeviceClient;
  starting?: Promise<void>;
};

// The state the link starts in: starting up, not paired. `ready` turns true once the boot sequence
// has read the device id, the pairing and the cached plugin set.
let current: HostState = {
  ready: false,
  status: 'idle',
  rejected: null,
  paired: false,
  url: null,
  everConnected: false,
  pairingTo: null,
  consent: false,
  commands: [],
  features: [],
  history: null,
  defaultUrl: DEFAULT_URL,
  demoUrl: DEMO_URL,
};
const listeners = new Set<() => void>();
const eventListeners = new Map<keyof HostEvents | 'pair-link', Set<(payload: never) => void>>();

/** Tell whoever listens for `event` (the Studio plugin, mostly). */
function fire<E extends keyof HostEvents>(event: E, payload: HostEvents[E]) {
  for (const fn of [...(eventListeners.get(event) ?? [])]) (fn as (p: HostEvents[E]) => void)(payload);
}

/**
 * The link reports an event; the shell uses it for what only it knows (a shapeshift://pair link
 * from the OS). A plugin gets the same events through `ctx.host.on`.
 */
export function emit<E extends keyof HostEvents>(event: E, payload: HostEvents[E]) {
  fire(event, payload);
}

/** Change what the link reports, and tell everyone: useHost() and the 'state' listeners. */
function update(patch: Partial<HostState>) {
  current = { ...current, ...patch };
  for (const l of [...listeners]) l();
  fire('state', current);
}

/** The link now, for useHost(): the same object `ctx.host.state` holds. */
export function useHost(): HostState {
  return React.useSyncExternalStore(subscribe, () => current);
}

function subscribe(fn: () => void) {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

// The shared modules plugins get through require(): one React, one React Native, one Cordis, the
// native modules in this binary (platform/native.ts), and useHost for the link.
export const runtime: Runtime = (hot.runtime ??= createRuntime({
  React,
  jsxRuntime,
  ReactNative,
  cordis,
  native: nativeModules,
  storage: dataBackend,
  extraApi: { useHost },
}));
const root = runtime.root;

export const getClient = () => hot.client ?? null;

// ---- pairing feedback ----
// If the computer can't be reached (wrong address, host not running, other network), say so once per
// attempt. The client keeps retrying in the background, so it still pairs if the host comes up; the
// error goes away when it connects.
const PAIR_TIMEOUT_MS = 8000;
let pairTimer: ReturnType<typeof setTimeout> | null = null;
let pairErrorShown = false;

function endPairing() {
  if (pairTimer) clearTimeout(pairTimer);
  pairTimer = null;
  update({ pairingTo: null });
}

function pairingFailed() {
  const url = current.pairingTo;
  if (!url || pairErrorShown) return;
  pairErrorShown = true;
  const local = /\/\/(localhost|127\.0\.0\.1)[:/]/.test(url);
  // The Studio turns this into its notification; the link only says what went wrong.
  fire('pair-failed', { url, local });
}

function onStatus(s: DeviceStatus) {
  if (current.pairingTo) {
    if (s.state === 'connected') {
      endPairing();
      update({ rejected: null });
    } else if (s.state === 'rejected') {
      endPairing();
    } else if (s.state === 'disconnected') {
      pairingFailed();
    }
  }
  update({
    status: s.state,
    rejected: s.rejected,
    everConnected: current.everConnected || s.state === 'connected',
    paired: !!hot.client?.paired && s.state !== 'rejected',
  });
}

/** What kind of phone this is. iOS only tells apps "iPhone" or "iPad", not which one. */
function phoneName() {
  const { Platform } = ReactNative;
  if (Platform.OS === 'android') return Platform.constants.Model;
  return Platform.OS === 'ios' && Platform.isPad ? 'iPad' : 'iPhone';
}

function newDeviceId() {
  const rnd = () => Math.floor(Math.random() * 0x100000000).toString(16).padStart(8, '0');
  return `${ReactNative.Platform.OS}-${rnd()}${rnd()}`;
}

/** The boot sequence: who this phone is, what it last ran, and then the host's state. */
export function startStudio() {
  return (hot.starting ??= (async () => {
    let deviceId = await deviceStore.get('deviceId');
    if (!deviceId) {
      deviceId = newDeviceId();
      await deviceStore.set('deviceId', deviceId);
    }
    const url = (await deviceStore.get('url')) ?? null;
    const client: DeviceClient = (hot.client = createDeviceClient({
      loader: runtime.loader,
      deviceId,
      fingerprint: STUDIO_FINGERPRINT,
      name: phoneName(),
      locale: deviceLocale(),
      store: deviceStore,
      ...(url ? { url } : {}),
      // The demo's address is a host inside the app (demo/), not a computer.
      connect: (u) => (isDemoUrl(u) ? connectDemo() : new WebSocket(u)),
      log: (m) => console.log('[shapeshift] ' + m),
      // A client replaced by a phone reset may still report its socket closing: ignore it.
      onChat: (msg) => hot.client === client && fire('chat', msg),
      // The conversation the computer keeps: the chat is built from it on connect.
      onChatSnapshot: (msg: ChatSnapshot) => hot.client === client && fire('snapshot', msg),
      onHistory: (h: History) => hot.client === client && update({ history: h }),
      // The computer's terminal menu, so "/" in the chat bar lists the same commands.
      onCommands: (commands) => hot.client === client && update({ commands }),
      onFeatures: (features) => hot.client === client && update({ features }),
      onCommandReply: (m) => hot.client === client && fire('command-reply', m),
      onStatus: (st) => hot.client === client && onStatus(st),
      // Each project on the computer is its own app, with its own data on the phone.
      onProject: (w) => runtime.switchApp(w),
      onProjectDeleted: (w) => runtime.deleteApp(w),
    }));
    // Offline first: run the last good plugin set from the cache before the host answers.
    try {
      await runtime.data.ready;
      await client.boot();
    } catch (e) {
      console.warn('[shapeshift] offline boot failed', e);
    }
    const consent = (await deviceStore.get(AI_CONSENT_KEY)) === '1';
    update({ ready: true, paired: client.paired, url, consent });
    if (client.paired && url) client.connect(url);
  })());
}

/**
 * Unpair the phone (/unpair in the chat): forget the pairing, delete the plugin code cache and the
 * app data on this phone, unload the plugins and go back to the Welcome screen. The computer's
 * project (plugins, history) is untouched; pairing again with it brings the plugins back.
 */
async function unpair() {
  await startStudio().catch(() => {});
  hot.client?.close();
  hot.client = undefined;
  if (pairTimer) clearTimeout(pairTimer);
  pairTimer = null;
  pairErrorShown = false;
  update({ ready: false });
  try {
    await runtime.reset();
    await resetEverything();
  } finally {
    // Even if deleting failed, start a new client so the app isn't stuck on the loading screen.
    hot.starting = undefined;
    fire('reset', null);
    await startStudio();
  }
}

async function pair(url: string, token: string) {
  await startStudio();
  await deviceStore.set('url', url);
  if (pairTimer) clearTimeout(pairTimer);
  pairErrorShown = false;
  update({ url, rejected: null, pairingTo: url });
  pairTimer = setTimeout(pairingFailed, PAIR_TIMEOUT_MS);
  hot.client!.connect(url, token);
}

/**
 * The one service of this module: what a plugin gets as `ctx.host`. Everything with a string in it
 * belongs to the plugin; this speaks the protocol and keeps this phone's own settings.
 */
export const host: HostService = {
  get state() {
    return current;
  },
  subscribe,
  on(event, listener) {
    const set = eventListeners.get(event) ?? new Set();
    eventListeners.set(event, set);
    set.add(listener as (payload: never) => void);
    return () => {
      set.delete(listener as (payload: never) => void);
    };
  },
  chat(text: string, images?: readonly ChatImage[]) {
    const client = hot.client;
    if (!client) return;
    if (images?.length) client.chat(text, images.map(({ id, mime, data }) => ({ id, mime, data })));
    else client.chat(text);
  },
  undo: () => hot.client?.undo(),
  rollback: (to: string) => hot.client?.rollback(to),
  stop: () => hot.client?.stop(),
  reset: () => hot.client?.reset(),
  answer: (id: string, answer: Record<string, QuestionValue>) => hot.client?.answer(id, answer),
  command: (name: string, args: string) => hot.client?.command(name, args),
  pair: (url: string, token: string) => void pair(url, token),
  startDemo(t: (text: string) => string) {
    setDemoTexts(t);
    const opening = demoOpening();
    connectDemo();
    void pair(DEMO_URL, DEMO_TOKEN);
    return opening;
  },
  unpair,
  wake: () => hot.client?.wake(),
  setTexts(t: (text: string) => string) {
    setDemoTexts(t);
  },
  setConsent(yes: boolean) {
    update({ consent: yes });
    void deviceStore.set(AI_CONSENT_KEY, yes ? '1' : '0').catch((e: unknown) => console.warn('[shapeshift] saving AI consent failed', e));
  },
  getPref: async (key: string) => (await deviceStore.get(key)) ?? null,
  setPref: async (key: string, value: string) => {
    await deviceStore.set(key, value);
  },
};

/**
 * Make the runtime and register `ctx.host` on it, before any plugin loads: a plugin that asks for
 * the link (inject: ['host']) waits for it, and useHost() has something to read from the first
 * render. `ready` settles once the service is up: load plugins after that.
 */
export function createHostLink() {
  const ready = Promise.resolve(root.plugin({ name: 'host', apply: (ctx: cordis.Context) => void ctx.provide('host', host) }));
  return { runtime, host, ready };
}
