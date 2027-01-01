// The phone side of Shapeshift: the plugin runtime (Cordis root, loader, slots) and the device
// link to the host (packages/runtime). Created once at app start.
//
// This file is the link, and only the link: the device client, the pairing, this phone's own
// settings and the boot sequence. It has no UI (what a chat event means for a screen is the
// chrome's business, state/presentation.ts for now, the Studio plugin after §10 phase 3). Plugins
// reach all of it through `ctx.studio` (the StudioLink contract, packages/runtime/src/link.ts).
import React from 'react';
import * as jsxRuntime from 'react/jsx-runtime';
import * as ReactNative from 'react-native';
import * as cordis from 'cordis';
import { bindPluginApi, createDeviceClient, createRuntime, STUDIO_PLUGIN, type ChatEventBody, type ChatSnapshot, type CheckpointInfo, type DeviceClient, type DeviceStatus, type PickResult, type PickSource, type Runtime, type StudioLink, type StudioLinkState } from '@shapeshift/runtime';
import { deviceLocale } from '@shapeshift/studio-plugin/i18n';
import { builtinPlugins } from '../builtin-plugins';
import { STUDIO_FINGERPRINT } from '@shapeshift/target-react-native/native';
import { connectDemo, DEMO_TOKEN, DEMO_URL, demoOpening, isDemoUrl } from '../demo';
import { pickImages } from '../platform/images';
import { nativeModules } from '../platform/native';
import { dataBackend, deviceStore, resetEverything } from '../platform/storage';

export const DEFAULT_URL = 'ws://localhost:8787';
/** Device store key: '1' once the user allowed messages to go to the AI agent. /unpair clears it. */
const AI_CONSENT_KEY = 'aiConsent';
/** Chrome preferences live under their own prefix: they share the store, not its keys. */
const PREF_PREFIX = 'studio:';

const EMPTY_STATE: StudioLinkState = Object.freeze({
  ready: false,
  paired: false,
  url: null,
  link: 'idle',
  everConnected: false,
  rejected: null,
  hostFeatures: [] as readonly string[],
  hostCommands: [] as readonly string[],
  checkpoints: [] as readonly CheckpointInfo[],
  currentId: null,
  undoId: null,
  aiConsent: false,
  appEmpty: true,
  demo: false,
});

// One runtime and one device client per app process. Metro's Fast Refresh re-runs this module when
// it (or something it imports) is edited; without this the reload made a second runtime (empty, so
// the Change button vanished) and a second client with the same device id, and the host dropping
// whichever connected first made the two reconnect forever.
const hot = ((globalThis as any).__shapeshiftStudio ??= {}) as {
  runtime?: Runtime;
  client?: DeviceClient;
  starting?: Promise<void>;
};

// ---------------- the link's state ----------------
// One frozen snapshot per change: the chrome reads it with useSyncExternalStore.
let current: StudioLinkState = EMPTY_STATE;
const listeners = new Set<() => void>();
const events = new Set<(e: ChatEventBody, at: number) => void>();
const snapshots = new Set<(s: ChatSnapshot) => void>();

function patch(next: Partial<StudioLinkState>) {
  let changed = false;
  for (const key of Object.keys(next) as (keyof StudioLinkState)[]) if (current[key] !== next[key]) changed = true;
  if (!changed) return;
  current = Object.freeze({ ...current, ...next });
  for (const l of [...listeners]) l();
}

const announce = (e: ChatEventBody, at: number) => {
  for (const fn of [...events]) fn(e, at);
};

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
      keep: [STUDIO_PLUGIN],
      // A checkpoint from before the host ever sent a chrome (a project's `init`, a /reset): show the
      // one in the binary, so undoing there does not keep the version the user just left.
      onKeptMissing: (name) => runtime.restartBuiltin(name),
      ...(url ? { url } : {}),
      // The demo's address is a host inside the app (demo/), not a computer.
      connect: (u) => (isDemoUrl(u) ? connectDemo() : new WebSocket(u)),
      log: (m) => console.log('[shapeshift] ' + m),
      // A client replaced by a phone reset may still report its socket closing: ignore it.
      onChat: (msg) => {
        if (hot.client !== client) return;
        announce(msg as unknown as ChatEventBody, Date.now());
      },
      // The conversation the computer keeps: the chat is built from it on connect.
      onChatSnapshot: (msg) => {
        if (hot.client !== client) return;
        for (const fn of [...snapshots]) fn(msg);
      },
      onHistory: (h) => {
        if (hot.client !== client) return;
        patch({ checkpoints: h.checkpoints, currentId: h.current, undoId: h.undo });
      },
      // The computer's terminal menu, so "/" in the chat bar lists the same commands.
      onCommands: (commands) => {
        if (hot.client !== client) return;
        patch({ hostCommands: commands });
      },
      onFeatures: (features) => {
        if (hot.client !== client) return;
        patch({ hostFeatures: features });
      },
      onStatus: (st: DeviceStatus) => {
        if (hot.client !== client) return;
        patch({
          link: st.state,
          rejected: st.rejected,
          everConnected: current.everConnected || st.state === 'connected',
          paired: !!hot.client?.paired && st.state !== 'rejected',
        });
      },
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
    const aiConsent = (await deviceStore.get(AI_CONSENT_KEY)) === '1';
    patch({ ready: true, paired: client.paired, url, aiConsent, demo: !!url && isDemoUrl(url) });
    if (client.paired && url) client.connect(url);
  })());
}

// App back in the foreground / network back: reconnect now instead of after the backoff.
export function wake() {
  hot.client?.wake();
}

/** The device link, as the chrome (a plugin) sees it through `ctx.studio`. */
export const link: StudioLink = {
  defaultUrl: DEFAULT_URL,
  state: () => current,
  subscribe(fn) {
    listeners.add(fn);
    return () => {
      listeners.delete(fn);
    };
  },

  chat(text, images) {
    hot.client?.chat(text, images);
  },
  answer(id, value) {
    hot.client?.answer(id, value);
  },
  stop() {
    hot.client?.stop();
  },
  undo() {
    hot.client?.undo();
  },
  rollback(to) {
    hot.client?.rollback(to);
  },
  reset() {
    hot.client?.reset();
  },
  command(name, args = '') {
    hot.client?.command(name, args);
  },

  async pair(url, token) {
    await startStudio();
    await deviceStore.set('url', url);
    patch({ url, rejected: null, demo: isDemoUrl(url) });
    hot.client!.connect(url, token);
  },

  async startDemo() {
    await link.pair(DEMO_URL, DEMO_TOKEN);
  },

  consent(allow) {
    patch({ aiConsent: allow });
    void deviceStore.set(AI_CONSENT_KEY, allow ? '1' : '').catch((e: unknown) => console.warn('[shapeshift] saving AI consent failed', e));
  },

  /**
   * Forget the pairing, delete the plugin code cache and the app data on this phone, unload the
   * plugins and go back to an unpaired phone. The computer's project (plugins, history) is
   * untouched; pairing again with it brings the plugins back.
   */
  async unpair() {
    await startStudio().catch(() => {});
    hot.client?.close();
    hot.client = undefined;
    patch({ ready: false });
    try {
      await runtime.reset();
      await resetEverything();
    } finally {
      // Even if deleting failed, start a new client so the app isn't stuck on the loading screen.
      hot.starting = undefined;
      patch({ paired: false, url: null, link: 'idle', rejected: null, hostFeatures: [], hostCommands: [], checkpoints: [], currentId: null, undoId: null, demo: false });
      await startStudio(); // new device id, not paired: the Welcome screen
    }
  },

  pickImages(source: PickSource, max: number): Promise<PickResult> {
    return pickImages(source, max);
  },

  prefs: {
    get: async (key) => (await deviceStore.get(PREF_PREFIX + key)) ?? null,
    set: (key, value) => deviceStore.set(PREF_PREFIX + key, value),
  },

  onEvent(fn) {
    events.add(fn);
    return () => {
      events.delete(fn);
    };
  },
  onSnapshot(fn) {
    snapshots.add(fn);
    return () => {
      snapshots.delete(fn);
    };
  },

  opening: () => (current.demo ? demoOpening() : null),
  setAppEmpty(empty) {
    patch({ appEmpty: empty });
  },
};

// The shared modules plugins get through require(): one React, one React Native, one Cordis, and
// the native modules in this binary (platform/native.ts). Below `link`: the runtime takes it.
export const runtime: Runtime = (hot.runtime ??= createRuntime({
  React,
  jsxRuntime,
  ReactNative,
  cordis,
  native: nativeModules,
  storage: dataBackend,
  // The device link above, which the chrome reaches as `ctx.studio`. Without it createCore falls
  // back to createStubLink(): the chrome then draws a frozen state and never hears from the phone
  // (unpair left it on ready:false, with no event left to correct it). It is created after
  // `link` because it cannot reference it earlier in the module.
  link,
  // The Studio itself: started before any code arrives, kept through a reset and an app switch,
  // and the version the loader rolls back to when a version the host sends crashes.
  builtin: builtinPlugins,
}));
// The chrome is a plugin, but the binary imports it statically (not through the loader), so its
// '@shapeshift/runtime' is this package and it needs the runtime it belongs to.
bindPluginApi(runtime.core);

