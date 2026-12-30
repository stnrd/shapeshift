// Shared test setup: throwaway projects, a scripted agent backend, and a "phone" (the real
// runtime + device client from @shapeshift/runtime) that talks to the host over a real WebSocket.
import type { ChatEvent, ChatSnapshot, CommandReply, History } from '@shapeshift/protocol';
import { createDeviceClient, createRuntime, type DeviceStore } from '@shapeshift/runtime';
import * as cordis from 'cordis';
import { fileURLToPath } from 'node:url';
import React from 'react';
import * as jsxRuntime from 'react/jsx-runtime';
import TestRenderer from 'react-test-renderer';
import type { AgentBackend, AgentEvent, PromptImage } from '../src/agent/backend.ts';
import type { Host, HostEvent } from '../src/host.ts';

// Throwaway projects, with the plugin fixtures: the React Native target's tests use the same ones.
export { makeProject, removeProjects } from '../../target-react-native/test/project.ts';

export const fixture = (p: string) => fileURLToPath(new URL('./fixtures/' + p, import.meta.url));
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function waitFor(fn: () => unknown, ms = 4000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try {
      if (fn()) return true;
    } catch {}
    await sleep(10);
  }
  return false;
}

/** A scripted agent: each prompt runs the next step (which edits files like an agent would). */
export function fakeBackend(steps: (() => void)[], o: { tool?: boolean; images?: boolean } = {}) {
  const prompts: string[] = [];
  /** The images passed with each prompt (undefined: none). */
  const imagesSent: (PromptImage[] | undefined)[] = [];
  let n = 0;
  const backend: AgentBackend & { prompts: string[]; imagesSent: (PromptImage[] | undefined)[] } = {
    name: 'fake',
    files: { instructions: 'AGENTS.md', skills: '.claude/skills' },
    model: { providerID: 'test', id: 'scripted' },
    ...(o.images && { images: true }),
    prompts,
    imagesSent,
    async createSession() {
      return { id: 'ses_fake' };
    },
    async *prompt(_sid, text, imgs): AsyncIterable<AgentEvent> {
      prompts.push(text);
      imagesSent.push(imgs);
      steps[n++]?.();
      if (o.tool) yield { type: 'tool', status: 'called', name: 'write', edits: true, path: 'plugins/home/index.tsx' };
      yield { type: 'text', delta: 'done' };
      yield { type: 'turn-end', outcome: 'succeeded', lastMessageId: 'm' + n };
    },
    async fork() {
      return { id: 'ses_fork' };
    },
    async interrupt() {},
  };
  return backend;
}

/** Every event the host reports from now on (host.on), for a test to look through. */
export function recordEvents(host: Pick<Host, 'on'>) {
  const events: HostEvent[] = [];
  host.on((e) => events.push(e));
  return events;
}

export const memoryStore = (kv = new Map<string, string>()): DeviceStore & { kv: Map<string, string> } => ({
  kv,
  get: async (k) => kv.get(k),
  set: async (k, v) => {
    kv.set(k, v);
  },
});

/** The Studio, minus React Native: runtime + device client, rendering the home screen. */
export interface PhoneOptions {
  fingerprint?: Record<string, string>;
  deviceId?: string;
  name?: string;
  store?: DeviceStore;
  healthMs?: number;
  locale?: string;
  deadMs?: number;
  /** What plugins get as react-native: host component names, and the parts of Platform code reads. */
  rn?: Record<string, unknown>;
  onFeatures?: (names: string[]) => void;
}

// The native modules a real phone's binary has. The Studio's own chrome (plugins/studio) imports
// some of them, so a phone without them cannot even load it; these stand in for loading, and for
// anything a component calls while the slot it registers is not the one under test.
// What plugins get as react-native: host component names, and the parts of Platform that code runs
// at module scope reads (a colour theme picks a font). A test passes what it wants on top.
const HOST_COMPONENTS = {
  View: 'View',
  Text: 'Text',
  Pressable: 'Pressable',
  Platform: { OS: 'ios', isPad: false, constants: {}, select: (o: Record<string, unknown>) => ('ios' in o ? o.ios : o.default) },
  // Every component file builds its styles at module scope, so this has to be here to load one.
  StyleSheet: { create: (styles: unknown) => styles, flatten: (style: unknown) => style, hairlineWidth: 1, absoluteFill: {} },
};

const stubNative = () => new Proxy({}, { get: (_t, key) => (key === '__esModule' ? true : () => null) });
const NATIVE = Object.fromEntries(
  ['react-native-vision-camera', 'react-native-vision-camera-barcode-scanner', 'react-native-webview', 'react-native-haptic-feedback', 'react-native-svg', 'react-native-reanimated', 'react-native-worklets', 'react-native-gesture-handler'].map((name) => [name, stubNative()]),
);

export function startPhone({
  fingerprint = { runtime: 'studio-0.1' },
  deviceId = 'phone-1',
  name,
  store = memoryStore(),
  healthMs = 150,
  deadMs,
  rn = {},
  locale,
  onFeatures,
}: PhoneOptions = {}) {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = false;
  // A real phone has the binary's native modules; the Studio's own chrome (plugins/studio) imports
  // some of them, so a phone without them cannot load it. Same mocks the pre-check renders with.
  const rt = createRuntime({ React, jsxRuntime, ReactNative: { ...HOST_COMPONENTS, ...rn }, cordis, native: NATIVE });
  const h = React.createElement;
  const r = TestRenderer.create(h(() => h('View', null, h(rt.Slot, { name: 'screen:home', fallback: h('Text', { testID: 'title' }, 'blank') }))));
  const chat: ChatEvent[] = [];
  const snapshots: ChatSnapshot[] = [];
  const histories: History[] = [];
  const statuses: string[] = [];
  const commands: string[][] = [];
  const replies: CommandReply[] = [];
  const client = createDeviceClient({
    loader: rt.loader,
    connect: (u) => new WebSocket(u),
    store,
    fingerprint,
    deviceId,
    healthMs,
    ...(deadMs !== undefined && { deadMs }),
    ...(name !== undefined && { name }),
    ...(locale !== undefined && { locale }),
    onChat: (m) => chat.push(m),
    onChatSnapshot: (m) => snapshots.push(m),
    onHistory: (h) => histories.push(h),
    onStatus: (s) => statuses.push(s.state),
    onCommands: (c) => commands.push(c),
    ...(onFeatures && { onFeatures }),
    onCommandReply: (m) => replies.push(m),
    onProject: (w) => rt.switchApp(w), // as the Studio does: each project has its own data
    onProjectDeleted: (w) => rt.deleteApp(w),
  });
  const title = () => {
    const n = r.root.findAll((x) => x.props.testID === 'title' && typeof x.type === 'string')[0];
    return n ? ([] as unknown[]).concat(n.props.children).join('') : undefined;
  };
  const text = () => JSON.stringify(r.toJSON());
  return {
    rt,
    r,
    client,
    store,
    chat,
    snapshots,
    histories,
    statuses,
    commands,
    replies,
    title,
    text,
    stop: () => {
      client.close();
      r.unmount();
    },
  };
}

/** React logs the errors the boundaries catch; silence the ones a test causes on purpose. */
export function quietConsoleError(expected: RegExp) {
  const orig = console.error;
  console.error = (...a: unknown[]) => {
    if (!expected.test(a.map(String).join(' '))) orig(...a);
  };
  return () => {
    console.error = orig;
  };
}
