// Shared test setup: throwaway projects, a scripted agent backend, and a "phone" (the real
// runtime + device client from @shapeshift/runtime) that talks to the host over a real WebSocket.
import type { ChatEvent, ChatSnapshot, CommandReply, History } from '@shapeshift/protocol';
import { createDeviceClient, createRuntime, type DeviceStore } from '@shapeshift/runtime';
import * as cordis from 'cordis';
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import React from 'react';
import * as jsxRuntime from 'react/jsx-runtime';
import TestRenderer from 'react-test-renderer';
import type { AgentBackend, AgentEvent, PromptImage } from '../src/agent/backend.ts';
import type { Host, HostEvent, ProjectConfig } from '../src/host.ts';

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

const projects: string[] = [];
/** Remove every project made by this test file (call from afterAll). */
export const removeProjects = () => {
  for (const w of projects.splice(0)) rmSync(w, { recursive: true, force: true });
};

/**
 * A new project with shapeshift.json, and the fake npm packages the fixtures import:
 * tiny-format (pure JS), fake-haptics and fake-camera (native: they have an ios/ folder).
 */
export function makeProject(config: ProjectConfig = { fingerprint: { runtime: 'studio-0.1' } }) {
  const dir = mkdtempSync(join(tmpdir(), 'shapeshift-test-'));
  projects.push(dir);
  writeFileSync(join(dir, 'shapeshift.json'), JSON.stringify(config));
  const pkg = (name: string, main: string, native = false) => {
    const p = join(dir, 'node_modules', name);
    mkdirSync(native ? join(p, 'ios') : p, { recursive: true });
    writeFileSync(join(p, 'package.json'), JSON.stringify({ name, version: '1.0.0', main: 'index.js' }));
    writeFileSync(join(p, 'index.js'), main);
  };
  pkg('tiny-format', 'exports.reps = (n) => n === 1 ? "1 rep" : n + " reps"\n');
  pkg('fake-haptics', 'module.exports = {}\n', true);
  pkg('fake-camera', 'module.exports = {}\n', true);
  return {
    dir,
    /** Write plugins/<name>/index.tsx from source text. */
    write(name: string, source: string) {
      mkdirSync(join(dir, 'plugins', name), { recursive: true });
      writeFileSync(join(dir, 'plugins', name, 'index.tsx'), source);
    },
    /** Copy a fixture file to plugins/<name>/index.tsx. */
    copy(name: string, fixturePath: string) {
      mkdirSync(join(dir, 'plugins', name), { recursive: true });
      cpSync(fixture(fixturePath), join(dir, 'plugins', name, 'index.tsx'));
    },
  };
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
  /** What plugins get as react-native: host component names. */
  rn?: Record<string, string>;
  onFeatures?: (names: string[]) => void;
}

export function startPhone({
  fingerprint = { runtime: 'studio-0.1' },
  deviceId = 'phone-1',
  name,
  store = memoryStore(),
  healthMs = 150,
  deadMs,
  rn = { View: 'View', Text: 'Text', Pressable: 'Pressable' },
  locale,
  onFeatures,
}: PhoneOptions = {}) {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = false;
  const rt = createRuntime({ React, jsxRuntime, ReactNative: rn, cordis });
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
