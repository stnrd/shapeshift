// The phone side of Shapeshift: the plugin runtime (Cordis root, loader, slots) and the device
// link to the host (packages/runtime). Created once at app start.
import React from 'react';
import * as jsxRuntime from 'react/jsx-runtime';
import * as ReactNative from 'react-native';
import * as cordis from 'cordis';
import * as visionCamera from 'react-native-vision-camera';
import * as barcodeScanner from 'react-native-vision-camera-barcode-scanner';
import { createDeviceClient, createRuntime, type DeviceClient, type DeviceStatus, type Runtime } from '@shapeshift/runtime';
import { deviceLocale, t } from '../i18n';
import { FINGERPRINT } from '../platform/fingerprint';
import { dataBackend, deviceStore, resetEverything } from '../platform/storage';
import { closeQuestions, handleHistory, handleHostEvent, markConnected, type HostEvent } from './events';
import { dismissToast, getState, resetState, showToast, update } from './store';

export const DEFAULT_URL = 'ws://localhost:8787';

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
// the native modules in this binary (FINGERPRINT.native). No per-plugin permission gate yet: any
// plugin can use the camera once the OS allows it (docs/native-modules.md §4).
export const runtime: Runtime = (hot.runtime ??= createRuntime({
  React,
  cordis,
  modules: {
    react: React,
    'react/jsx-runtime': jsxRuntime,
    'react-native': ReactNative,
    'react-native-vision-camera': visionCamera,
    'react-native-vision-camera-barcode-scanner': barcodeScanner,
  },
  storage: dataBackend,
}));

export const getClient = () => hot.client ?? null;

function onStatus(s: DeviceStatus) {
  const state = getState();
  const connecting = s.state === 'connected' && state.link !== 'connected';
  if (connecting) markConnected();
  // The host isn't working on anything (e.g. it restarted mid-turn): the turn-end we're waiting
  // for will never come, so stop showing progress and unlock the input.
  if (connecting && !s.hostBusy && state.progress) update({ progress: null, items: closeQuestions() });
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

function newDeviceId() {
  const rnd = () => Math.floor(Math.random() * 0x100000000).toString(16).padStart(8, '0');
  return `ios-${rnd()}${rnd()}`;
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
      fingerprint: FINGERPRINT,
      locale: deviceLocale(),
      store: deviceStore,
      ...(url ? { url } : {}),
      connect: (u) => new WebSocket(u),
      log: (m) => console.log('[shapeshift] ' + m),
      // A client replaced by a phone reset may still report its socket closing: ignore it.
      onChat: (msg) => hot.client === client && handleHostEvent(msg as unknown as HostEvent),
      onHistory: (h) => hot.client === client && handleHistory(h),
      onStatus: (st) => hot.client === client && hot.onStatus?.(st),
    }));
    // Offline first: run the last good plugin set from the cache before the host answers.
    try {
      await runtime.data.ready;
      await client.boot();
    } catch (e) {
      console.warn('[shapeshift] offline boot failed', e);
    }
    update({ ready: true, paired: client.paired, url });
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
 * Reset the phone (/reset in the chat): forget the pairing, delete the plugin code cache and the
 * app data on this phone, unload the plugins and go back to the Welcome screen. The computer's
 * workspace (plugins, history) is untouched; pairing again with it brings the plugins back.
 */
export async function resetPhone() {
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
