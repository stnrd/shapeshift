// The phone side of Shapeshift: the plugin runtime (Cordis root, loader, slots) and the device
// link to the host (packages/runtime). Created once at app start.
import React from 'react';
import * as jsxRuntime from 'react/jsx-runtime';
import * as ReactNative from 'react-native';
import * as cordis from 'cordis';
import { createDeviceClient, createRuntime, type DeviceClient, type DeviceStatus, type Runtime } from '@shapeshift/runtime';
import { STUDIO_FINGERPRINT } from '@shapeshift/target-react-native/native';
import { connectDemo, isDemoUrl } from '../demo';
import { deviceLocale, t } from '../i18n';
import { nativeModules } from '../platform/native';
import { dataBackend, deviceStore, resetEverything } from '../platform/storage';
import { handleHistory, handleHostEvent, handleSnapshot, type HostEvent } from './events';
import { withPlatformPreview, type PreviewOS, type PreviewPlatform } from './preview-platform';
import { dismissToast, getState, nextId, pushItem, resetState, showToast, update } from './store';

export const DEFAULT_URL = 'ws://localhost:8787';
/** Device store key: '1' once the user allowed messages to go to the AI agent. /unpair clears it. */
const AI_CONSENT_KEY = 'aiConsent';

export function saveAiConsent() {
  void deviceStore.set(AI_CONSENT_KEY, '1').catch((e: unknown) => console.warn('[shapeshift] saving AI consent failed', e));
}

// One runtime and one device client per app process. Metro's Fast Refresh re-runs this module when
// it (or something it imports) is edited; without this the reload made a second runtime (empty, so
// the Change button vanished) and a second client with the same device id, and the host dropping
// whichever connected first made the two reconnect forever.
const hot = ((globalThis as any).__shapeshiftStudio ??= {}) as {
  runtime?: Runtime;
  client?: DeviceClient;
  starting?: Promise<void>;
  onStatus?: (s: DeviceStatus) => void;
};

// The shared modules plugins get through require(): one React, one React Native, one Cordis, and
// the native modules in this binary (platform/native.ts).
const DEVICE_OS: PreviewOS = ReactNative.Platform.OS === 'android' ? 'android' : 'ios';
const previewOS = (): PreviewOS => {
  const selected = getState().previewPlatform ?? 'device';
  return selected === 'device' ? DEVICE_OS : selected;
};
const pluginReactNative = withPlatformPreview(ReactNative, previewOS);

export const runtime: Runtime = (hot.runtime ??= createRuntime({
  React,
  jsxRuntime,
  ReactNative: pluginReactNative,
  cordis,
  native: nativeModules,
  storage: dataBackend,
}));

type PluginVersion = { name: string; code: string; hash: string };

async function reloadForPreview(plugins: PluginVersion[]) {
  const loaded: PluginVersion[] = [];
  for (const plugin of plugins) {
    if (runtime.loader.current.get(plugin.name)?.hash !== plugin.hash) return { ok: false, loaded };
    try {
      const result = await runtime.loader.load(plugin.name, plugin.code, plugin.hash, { silent: true });
      if (!result.ok) return { ok: false, loaded };
    } catch {
      return { ok: false, loaded };
    }
    loaded.push(plugin);
  }
  return { ok: true, loaded };
}

async function changePreview(next: PreviewPlatform): Promise<boolean> {
  const previous = getState().previewPlatform ?? 'device';
  if (previous === next) return true;
  const plugins = [...runtime.loader.current].map(([name, plugin]) => ({ name, code: plugin.code, hash: plugin.hash }));
  update({ previewPlatform: next });
  const result = await reloadForPreview(plugins);
  if (result.ok) return true;
  update({ previewPlatform: previous });
  await reloadForPreview(result.loaded);
  showToast({ title: t('That preview didn’t work. Your app is unchanged.'), undo: false });
  return false;
}

let previewQueue: Promise<void> = Promise.resolve();

export function previewAppAs(next: PreviewPlatform): Promise<boolean> {
  const result = previewQueue.then(() => changePreview(next));
  previewQueue = result.then(
    () => undefined,
    () => undefined,
  );
  return result;
}

export const getClient = () => hot.client ?? null;

function onStatus(s: DeviceStatus) {
  const state = getState();
  if (state.pairingTo) {
    if (s.state === 'connected') {
      endPairing();
      if (getState().toast?.tone === 'error') dismissToast();
    } else if (s.state === 'rejected') {
      endPairing();
      showToast({ tone: 'error', title: t('Your computer didn’t accept this phone'), detail: t('Get a new code with 2 (pair) in the menu on your computer.'), undo: false });
    } else if (s.state === 'disconnected') {
      pairingFailed();
    }
  }
  update({
    link: s.state,
    rejected: s.rejected,
    everConnected: state.everConnected || s.state === 'connected',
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

// The client calls the latest onStatus, so edits to it still apply after a Fast Refresh.
hot.onStatus = onStatus;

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
      onChat: (msg) => hot.client === client && handleHostEvent(msg as unknown as HostEvent),
      // The conversation the computer keeps: the chat is built from it on connect.
      onChatSnapshot: (msg) => hot.client === client && handleSnapshot(msg),
      onHistory: (h) => hot.client === client && handleHistory(h),
      // The computer's terminal menu, so "/" in the chat bar lists the same commands.
      onCommands: (commands) => hot.client === client && update({ hostCommands: commands }),
      onFeatures: (hostFeatures) => hot.client === client && update({ hostFeatures }),
      onCommandReply: (m) => hot.client === client && pushItem({ kind: 'output', id: nextId('o'), command: m.name, text: m.text, at: Date.now() }),
      onStatus: (st) => hot.client === client && hot.onStatus?.(st),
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
    update({ ready: true, paired: client.paired, url, aiConsent });
    if (client.paired && url) client.connect(url);
  })());
}

// Pairing feedback: if the computer can't be reached (wrong address, host not running, other
// network), say so once per attempt. The client keeps retrying in the background, so it still
// pairs if the host comes up; the error goes away when it connects.
const PAIR_TIMEOUT_MS = 8000;
let pairTimer: ReturnType<typeof setTimeout> | null = null;
let pairErrorShown = false;

function endPairing() {
  if (pairTimer) clearTimeout(pairTimer);
  pairTimer = null;
  update({ pairingTo: null });
}

function pairingFailed() {
  const url = getState().pairingTo;
  if (!url || pairErrorShown) return;
  pairErrorShown = true;
  const local = /\/\/(localhost|127\.0\.0\.1)[:/]/.test(url);
  showToast({
    tone: 'error',
    title: t('Can’t reach your computer'),
    detail: local
      ? t('{{url}} points at this phone. Start the host with --url ws://<your computer’s IP>:8787.', { url })
      : t('{{url}}. Check the address, the Wi-Fi network and that Shapeshift is running.', { url }),
    undo: false,
  });
}

/**
 * Unpair the phone (/unpair in the chat): forget the pairing, delete the plugin code cache and the
 * app data on this phone, unload the plugins and go back to the Welcome screen. The computer's
 * project (plugins, history) is untouched; pairing again with it brings the plugins back.
 */
export async function unpairPhone() {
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
    resetState();
    await startStudio(); // new device id, not paired: the Welcome screen
  }
}

export async function pair(url: string, token: string) {
  await startStudio();
  await deviceStore.set('url', url);
  if (pairTimer) clearTimeout(pairTimer);
  pairErrorShown = false;
  if (getState().toast?.tone === 'error') dismissToast();
  update({ url, rejected: null, pairing: false, pairingTo: url });
  pairTimer = setTimeout(pairingFailed, PAIR_TIMEOUT_MS);
  hot.client!.connect(url, token);
}

// App back in the foreground / network back: reconnect now instead of after the backoff.
export function wake() {
  hot.client?.wake();
}
