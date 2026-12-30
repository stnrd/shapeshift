/// <reference types="node" />
// Demo mode: the real device client and plugin runtime, paired with the demo host instead of a
// computer. The plugins are the compiled ones the app ships with.
import { execFileSync } from 'child_process';
import { join } from 'path';
import * as cordis from 'cordis';
import React from 'react';
import * as jsxRuntime from 'react/jsx-runtime';
import * as ReactNative from 'react-native';
import TestRenderer, { act } from 'react-test-renderer';
import { createDeviceClient, createRuntime, ROOT, type ChatEvent, type ChatSnapshot, type DeviceClient, type History } from '@shapeshift/runtime';
import { BUNDLES } from '../src/demo/bundles.generated';
import { createDemoHost } from '../src/demo/host';
import { demoScript } from '../src/demo/script';

// The demo says what the Studio's plugin tells it to say: here, in English.
const script = demoScript((text: string) => text);
import { handleHistory, handleHostEvent, handleSnapshot, type HostEvent } from '../../../packages/host/studio-seed/plugins/@studio/events';
import { dismissToast, getState, update } from '../../../packages/host/studio-seed/plugins/@studio/store';

const NO_PAUSES = { think: 0, write: 0, word: 0, undo: 0 };
// The food scanner's camera, on a phone without one.
const native = {
  'react-native-vision-camera': {
    Camera: () => null,
    useCameraDevice: () => undefined,
    useCameraPermission: () => ({ hasPermission: false, canRequestPermission: false, requestPermission: async () => false }),
  },
  'react-native-vision-camera-barcode-scanner': { useBarcodeScannerOutput: () => ({}) },
};
const SCANNER = 'Make a food scanner: scan a barcode and show the Nutri-Score and nutrition facts';
const SNAKE = 'Make a Snake game, in an app library';
const RAINBOW = 'Make the snake rainbow and faster every 5 points';
const FIREWORKS = 'Make a fireworks app: tap the screen to launch fireworks';
const clients: DeviceClient[] = [];

afterEach(() => {
  for (const c of clients.splice(0)) c.close(); // stops the host's heartbeat
});

async function waitFor(fn: () => unknown, ms = 3000) {
  for (let i = 0; i < ms / 5; i++) {
    if (fn()) return;
    await new Promise((r) => setTimeout(r, 5));
  }
  throw new Error('waited too long for: ' + fn);
}

/** A phone: a runtime and a device client on `kv` (its storage), connected to a new demo host. */
async function phone(kv = new Map<string, string>(), pairToken?: string, pace = NO_PAUSES) {
  const rt = createRuntime({ React, jsxRuntime, ReactNative, cordis, native });
  await rt.data.ready;
  await new Promise((r) => setTimeout(r, 0)); // cordis starts the ui service asynchronously
  const store = { get: async (k: string) => kv.get(k), set: async (k: string, v: string) => void kv.set(k, v) };
  const host = createDemoHost({ script, store, pace });
  const chat: ChatEvent[] = [];
  const snapshots: ChatSnapshot[] = [];
  let history: History | null = null;
  let features: string[] = [];
  const client = createDeviceClient({
    loader: rt.loader,
    deviceId: 'test-phone',
    fingerprint: {},
    store,
    healthMs: 0,
    connect: () => host.connect(),
    onChat: (ev) => chat.push(ev),
    onChatSnapshot: (s) => snapshots.push(s),
    onHistory: (h) => (history = h),
    onFeatures: (f) => (features = f),
  });
  clients.push(client);
  await client.boot();
  client.connect('demo://shapeshift', pairToken);

  const ends = () => chat.filter((e) => e.type === 'turn-end');
  return {
    kv,
    client,
    chat,
    snapshots,
    history: () => history!,
    features: () => features,
    plugins: () => Object.fromEntries([...rt.loader.current].map(([name, p]) => [name, p.hash])),
    screens: () => rt.screens().map((s) => s.name).sort(),
    /** The texts on the home screen, rendered. */
    async home() {
      let r!: TestRenderer.ReactTestRenderer;
      await act(async () => {
        r = TestRenderer.create(React.createElement(rt.Slot, { name: 'screen:home' }));
      });
      const texts = r.root.findAllByType(ReactNative.Text).map((n) => [n.props.children].flat().join(''));
      act(() => r.unmount());
      return texts;
    },
    /** Send a message and wait for the end of its turn: the turn-end event. */
    async say(text: string) {
      const before = ends().length;
      client.chat(text);
      await waitFor(() => ends().length > before);
      await client.idle();
      return ends().at(-1)!;
    },
    turnEnds: ends,
  };
}

/** Once connected, send the opening message (the chat does, after consent) and wait for its turn. */
async function open(p: Awaited<ReturnType<typeof phone>>) {
  await waitFor(() => p.client.status.state === 'connected');
  p.client.chat(script.opening());
  await waitFor(() => p.turnEnds().length === 1 && p.screens().length === 1);
  return p;
}

/** A phone that pressed "Try the demo", allowed the AI and waited for the opening turn. */
const demo = async () => open(await phone(new Map(), 'demo'));

it('sends nothing by itself after pairing: the phone sends the opening, after asking for consent', async () => {
  const p = await phone(new Map(), 'demo');
  await waitFor(() => p.client.status.state === 'connected');
  await new Promise((r) => setTimeout(r, 50));
  expect(p.chat).toEqual([]);
  expect(p.plugins()).toEqual({});
});

it('ships bundles that match the plugin sources and the compiler', () => {
  execFileSync('node', ['demo/build.mjs', '--check'], { cwd: join(__dirname, '..'), stdio: 'pipe' });
});

it('pairs without a computer and builds the food scanner from the opening message', async () => {
  const p = await demo();
  expect(p.client.paired).toBe(true);
  expect(p.client.status.state).toBe('connected');
  expect(p.chat[0]).toMatchObject({ type: 'user', text: SCANNER });
  expect(p.chat.find((e) => e.type === 'tool')).toMatchObject({ name: 'write', path: 'plugins/food-scanner/index.tsx' });
  expect(p.turnEnds()[0]).toMatchObject({
    outcome: 'succeeded',
    changed: true,
    commit: 'demo-1',
    summary: { title: 'Added a food scanner' },
    suggestions: [SNAKE],
  });
  expect(p.plugins()).toEqual({ 'food-scanner': BUNDLES.scannerHome.hash });
  expect(p.screens()).toEqual(['home']);
  expect(await p.home()).toEqual(expect.arrayContaining(['Label']));
  expect(p.history()).toMatchObject({ checkpoints: [{ id: 'demo-1', title: 'Added a food scanner' }], current: 'demo-1', undo: ROOT });
});

it('answers anything else with what the demo can do and how to leave it', async () => {
  const p = await demo();
  const end = await p.say('Add a leaderboard with my friends');
  expect(end).toMatchObject({ changed: false, suggestions: [SNAKE] });
  expect(end.commit).toBe('demo-1'); // the checkpoint it stayed on, as with a real host
  const reply = p.chat.filter((e) => e.type === 'text' && e.turn === end.turn).map((e) => e.delta).join('');
  expect(reply).toContain('You’re in demo mode');
  expect(reply).toContain(`- ${SNAKE}`);
  expect(reply).toContain('`/unpair`');
  expect(p.plugins()).toEqual({ 'food-scanner': BUNDLES.scannerHome.hash });
  expect(p.history().checkpoints).toHaveLength(1);
});

it('moves the scanner into an app library with Snake, then adds the rainbow and fireworks in either order', async () => {
  const p = await demo();
  expect(await p.say(SNAKE)).toMatchObject({ commit: 'demo-2', summary: { title: 'Added an app library with Snake' }, suggestions: [RAINBOW, FIREWORKS] });
  expect(p.plugins()).toEqual({ 'food-scanner': BUNDLES.scanner.hash, library: BUNDLES.library.hash, snake: BUNDLES.snake.hash });
  expect(p.screens()).toEqual(['food-scanner', 'home', 'snake']);
  expect(await p.home()).toEqual(expect.arrayContaining(['Library', 'Food & Drink', 'Games']));
  expect(await p.say(RAINBOW)).toMatchObject({ commit: 'demo-3', summary: { title: 'Rainbow snake that speeds up' }, suggestions: [FIREWORKS] });
  expect(p.plugins().snake).toBe(BUNDLES.snakeRainbow.hash);
  expect(await p.say(FIREWORKS)).toMatchObject({ commit: 'demo-4', summary: { title: 'Added a fireworks app' }, suggestions: [] });
  expect(p.plugins()).toEqual({ 'food-scanner': BUNDLES.scanner.hash, library: BUNDLES.library.hash, snake: BUNDLES.snakeRainbow.hash, fireworks: BUNDLES.fireworks.hash });
  expect(p.screens()).toEqual(['fireworks', 'food-scanner', 'home', 'snake']);
  expect(await p.home()).toEqual(expect.arrayContaining(['Entertainment']));
  // Nothing left to ask for.
  expect(await p.say('Make it rainbow')).toMatchObject({ changed: false, suggestions: [] });

  const q = await demo();
  await q.say('Ik wil vuurwerk');
  expect(q.plugins()).toEqual({ 'food-scanner': BUNDLES.scanner.hash, library: BUNDLES.library.hash, fireworks: BUNDLES.fireworks.hash });
  await q.say('Een slang graag');
  await q.say('In regenboogkleuren');
  expect(q.plugins()).toEqual({ 'food-scanner': BUNDLES.scanner.hash, library: BUNDLES.library.hash, snake: BUNDLES.snakeRainbow.hash, fireworks: BUNDLES.fireworks.hash });
});

it('undoes, redoes and starts fresh like a real host', async () => {
  const p = await demo();
  await p.say(SNAKE);
  expect(p.history()).toMatchObject({ current: 'demo-2', undo: 'demo-1' });

  p.client.undo();
  await waitFor(() => p.history().current === 'demo-1' && p.plugins()['food-scanner'] === BUNDLES.scannerHome.hash && !p.plugins().snake);
  expect(p.chat.at(-1)).toMatchObject({ type: 'rolled-back', current: 'demo-1', title: 'Added a food scanner' });
  expect(p.history().undo).toBe('demo-2');

  p.client.undo(); // an undo right after an undo is a redo
  await waitFor(() => p.history().current === 'demo-2' && p.plugins().snake === BUNDLES.snake.hash);

  p.client.undo();
  await waitFor(() => p.history().current === 'demo-1');
  // A change made from an older checkpoint skips over the later one.
  await p.say(FIREWORKS);
  expect(p.history()).toMatchObject({ checkpoints: [{ id: 'demo-1' }, { id: 'demo-2', skipped: true }, { id: 'demo-3' }], current: 'demo-3', undo: 'demo-1' });

  p.client.reset();
  await waitFor(() => p.history().current === ROOT && p.screens().length === 0);
  expect(p.chat.at(-1)).toMatchObject({ type: 'status', phase: 'reset' });
  expect(p.history().undo).toBe('demo-3');
  // From the empty app the scanner is what it suggests.
  expect(await p.say('Make it rainbow')).toMatchObject({ changed: false, suggestions: [SCANNER] });
  expect(await p.say('A food scanner please')).toMatchObject({ commit: 'demo-4' });
  expect(p.plugins()).toEqual({ 'food-scanner': BUNDLES.scannerHome.hash });
});

it('goes to any checkpoint and back like a real host', async () => {
  const p = await demo();
  expect(p.features()).toEqual(['rollback']);
  await p.say(SNAKE);
  await p.say(RAINBOW);
  p.client.rollback('demo-1');
  await waitFor(() => p.history().current === 'demo-1' && !p.plugins().snake);
  expect(p.chat.at(-1)).toMatchObject({ type: 'rolled-back', current: 'demo-1' });
  p.client.rollback('demo-3');
  await waitFor(() => p.history().current === 'demo-3' && p.plugins().snake === BUNDLES.snakeRainbow.hash);
  p.client.rollback(ROOT);
  await waitFor(() => p.history().current === ROOT && p.screens().length === 0);
  expect(p.history().undo).toBe('demo-3');
  p.client.rollback('demo-9');
  await waitFor(() => p.chat.at(-1)!.type === 'error');
  expect(p.history().current).toBe(ROOT);
});

it('stops a turn: nothing changes, and the next message runs', async () => {
  const p = await open(await phone(new Map(), 'demo', { ...NO_PAUSES, think: 200 }));
  p.client.chat(SNAKE);
  await waitFor(() => p.chat.some((e) => e.type === 'user' && e.text === SNAKE));
  p.client.rollback('demo-1'); // not while it works
  await waitFor(() => p.chat.some((e) => e.type === 'error' && /still working/.test(e.message ?? '')));
  p.client.stop();
  await waitFor(() => p.turnEnds().length === 2);
  expect(p.turnEnds().at(-1)).toMatchObject({ outcome: 'interrupted', stopped: true, changed: false });
  expect(p.chat.some((e) => e.type === 'status' && e.phase === 'stopping')).toBe(true);
  await new Promise((r) => setTimeout(r, 300)); // past where the stopped turn would have changed the app
  expect(p.history()).toMatchObject({ current: 'demo-1' });
  expect(p.plugins()).toEqual({ 'food-scanner': BUNDLES.scannerHome.hash });
  expect(await p.say(SNAKE)).toMatchObject({ commit: 'demo-2' });
});

it('is still there after the app restarts, and does not send the opening message again', async () => {
  const first = await demo();
  await first.say(SNAKE);
  await waitFor(() => JSON.parse(first.kv.get('committed') ?? '{}').snake === BUNDLES.snake.hash);
  first.client.close();

  const again = await phone(first.kv);
  await waitFor(() => again.client.status.state === 'connected' && again.history()?.current === 'demo-2');
  await again.client.idle();
  expect(again.plugins()).toEqual({ 'food-scanner': BUNDLES.scanner.hash, library: BUNDLES.library.hash, snake: BUNDLES.snake.hash });
  expect(again.chat).toEqual([]);
  // The chat comes back as a snapshot of the conversation, not as replayed events.
  const kept = again.snapshots.at(-1)!;
  expect(kept.live).toBeUndefined();
  expect(kept.entries.map((e) => e.entry.type)).toEqual(['user', 'turn-end', 'user', 'turn-end']);
  update({ items: [], progress: null, toast: null, sheet: { open: true, tab: 'chat' } });
  handleSnapshot(kept);
  expect(getState().items).toMatchObject([
    { kind: 'user', text: SCANNER },
    { kind: 'change', checkpointId: 'demo-1' },
    { kind: 'user', text: SNAKE },
    { kind: 'change', checkpointId: 'demo-2' },
  ]);
  expect(getState().toast).toBeNull();
  expect(await again.say('Fireworks!')).toMatchObject({ commit: 'demo-3' });
});

it('starts a new demo when the phone pairs again', async () => {
  const first = await demo();
  await first.say(SNAKE);
  first.client.close();
  // Unpairing empties the phone's storage; here only the pairing code says it is a new start.
  const again = await open(await phone(new Map(), 'demo'));
  expect(again.history()).toMatchObject({ checkpoints: [{ id: 'demo-1' }], current: 'demo-1' });
});

it('shows in the Studio as a normal turn: the message, then a change card, a toast and the app', async () => {
  update({ items: [], progress: null, toast: null, sheet: { open: true, tab: 'chat' } });
  const p = await demo();
  for (const ev of p.chat) handleHostEvent(ev as unknown as HostEvent);
  handleHistory(p.history());
  const s = getState();
  expect(s.items).toMatchObject([
    { kind: 'user', text: SCANNER },
    { kind: 'change', checkpointId: 'demo-1', title: 'Added a food scanner' },
  ]);
  expect(s.progress).toBeNull();
  expect(s.sheet.open).toBe(false);
  expect(s.toast).toMatchObject({ title: 'Added a food scanner', undo: true });
  expect(s.suggestions).toEqual([SNAKE]);
  expect(s).toMatchObject({ currentId: 'demo-1', undoId: ROOT });
  dismissToast(); // stops its timer
});
