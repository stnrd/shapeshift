/// <reference types="node" />
// The device link against a scripted host: pairing, code verification, apply, health commit,
// render-crash rollback, cache hits. Ported from the spike's test/device-hermes.js.
import { createHash } from 'node:crypto';
import type { HostMessage } from '@shapeshift/protocol';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { contentHash, createDeviceClient, sign, type Socket } from '../src';
import React from 'react';
import { boot, plugin, waitFor } from './helpers';

const titled = (title: string) => plugin(`function Home() { return h(Text, { testID: 'title' }, ${JSON.stringify(title)}); }`);
const code = {
  v1: titled('Workouts v1'),
  v2: titled('Workouts v2'),
  broken: plugin(`function Home() { throw new Error('the agent wrote a bug'); }`),
};
const hash = (k: keyof typeof code) => contentHash(code[k]);
const SECRET = 'a'.repeat(64);

beforeAll(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterAll(() => {
  vi.restoreAllMocks();
});

it('content hash matches the host compiler (SHA-256, first 16 hex chars)', () => {
  expect(hash('v1')).toBe(createHash('sha256').update(code.v1).digest('hex').slice(0, 16));
});

it('speaks the protocol with a host: pair, verify code, apply, commit, roll back', async () => {
  const { rt, r } = await boot();
  const title = () => r.root.findAll((x) => x.props.testID === 'title' && typeof x.type === 'string')[0]?.props.children;

  const kv = new Map<string, string>();
  const fromDevice: any[] = [];
  let socket!: Socket;
  const toDevice = (msg: HostMessage) => socket.onmessage!({ data: JSON.stringify(msg) });
  const codeMsg = (k: keyof typeof code, mac = sign(SECRET, 'code:' + hash(k))): HostMessage => ({ t: 'code', hash: hash(k), code: code[k], mac });
  const committed = () => JSON.parse(kv.get('committed') ?? '{}').workouts;

  const client = createDeviceClient({
    loader: rt.loader,
    deviceId: 'test-1',
    healthMs: 50,
    fingerprint: { runtime: 'studio-0.1' },
    store: { get: async (k) => kv.get(k), set: async (k, v) => void kv.set(k, v) },
    connect: () =>
      (socket = { readyState: 1, send: (s) => fromDevice.push(JSON.parse(s)), close() {}, onmessage: null, onclose: null, onerror: null }),
  });
  client.connect('mem://host', 'TOKEN');
  await waitFor(() => socket);

  toDevice({ t: 'challenge', nonce: 'n1' });
  expect(await waitFor(() => fromDevice[0]?.t === 'hello')).toBe(true);
  expect(fromDevice[0]).toMatchObject({ v: 1, deviceId: 'test-1', auth: { pairToken: 'TOKEN' }, fingerprint: { runtime: 'studio-0.1' } });

  toDevice({ t: 'welcome', secret: SECRET });
  expect(client.paired).toBe(true);
  // The welcome says whether the host is in the middle of an agent turn.
  expect(client.status.hostBusy).toBe(false);
  toDevice({ t: 'welcome', busy: true });
  expect(client.status.hostBusy).toBe(true);
  toDevice({ t: 'welcome' });
  expect(client.status.hostBusy).toBe(false);
  toDevice({ t: 'state', rev: 1, plugins: { workouts: hash('v1') } });
  expect(await waitFor(() => fromDevice.some((m) => m.t === 'need' && m.hashes[0] === hash('v1')))).toBe(true);

  // Bad MAC: refused, nothing rendered.
  toDevice(codeMsg('v1', '0'.repeat(64)));
  expect(await waitFor(() => client.status.codeRejected === 1)).toBe(true);
  expect(title()).toBe('blank');

  toDevice(codeMsg('v1'));
  expect(await waitFor(() => title() === 'Workouts v1')).toBe(true);
  expect(await waitFor(() => committed() === hash('v1'))).toBe(true);

  toDevice({ t: 'state', rev: 2, plugins: { workouts: hash('v2') } });
  toDevice(codeMsg('v2'));
  expect(await waitFor(() => title() === 'Workouts v2')).toBe(true);
  expect(await waitFor(() => committed() === hash('v2'))).toBe(true);

  // A render crash rolls back to the last good version and tells the host.
  toDevice({ t: 'state', rev: 3, plugins: { workouts: hash('broken') } });
  toDevice(codeMsg('broken'));
  expect(await waitFor(() => fromDevice.some((m) => m.t === 'event' && m.type === 'rolled-back') && title() === 'Workouts v2')).toBe(true);
  expect(fromDevice.some((m) => m.t === 'event' && m.type === 'render-error' && m.hash === hash('broken'))).toBe(true);

  // Going back to a version the device has seen needs no code from the host.
  const needsBefore = fromDevice.filter((m) => m.t === 'need').length;
  toDevice({ t: 'state', rev: 4, plugins: { workouts: hash('v1') } });
  expect(await waitFor(() => title() === 'Workouts v1')).toBe(true);
  expect(fromDevice.filter((m) => m.t === 'need')).toHaveLength(needsBefore);

  client.close();
  r.unmount();
});

// The chrome is a kept plugin: the phone never unloads it. A checkpoint from before the host ever
// sent one (a project's `init`) leaves it out of the state, and the phone has to show the chrome it
// carried then, not the version the user just undid.
it('a kept plugin the state leaves out goes back to the built-in version', async () => {
  const builtin = {
    studio: {
      name: 'studio',
      inject: ['ui'],
      apply(ctx: { ui: { screen(name: string, fn: () => unknown): void } }) {
        ctx.ui.screen('home', () => React.createElement('Text', { testID: 'title' }, 'Built-in chrome'));
      },
    },
  };
  const { rt, r } = await boot(undefined, { builtin });
  const title = () => r.root.findAll((x) => x.props.testID === 'title' && typeof x.type === 'string')[0]?.props.children;
  expect(title()).toBe('Built-in chrome');

  const kv = new Map<string, string>();
  const fromDevice: any[] = [];
  let socket!: Socket;
  const toDevice = (msg: HostMessage) => socket.onmessage!({ data: JSON.stringify(msg) });
  const codeMsg = (k: keyof typeof code): HostMessage => ({ t: 'code', hash: hash(k), code: code[k], mac: sign(SECRET, 'code:' + hash(k)) });
  const restarted: string[] = [];
  const client = createDeviceClient({
    loader: rt.loader,
    deviceId: 'test-keep',
    healthMs: 50,
    fingerprint: { runtime: 'studio-0.1' },
    store: { get: async (k) => kv.get(k), set: async (k, v) => void kv.set(k, v) },
    keep: ['studio'],
    onKeptMissing: async (name) => {
      restarted.push(name);
      await rt.restartBuiltin(name);
    },
    connect: () =>
      (socket = { readyState: 1, send: (s) => fromDevice.push(JSON.parse(s)), close() {}, onmessage: null, onclose: null, onerror: null }),
  });
  client.connect('mem://host', 'TOKEN');
  await waitFor(() => socket);
  toDevice({ t: 'challenge', nonce: 'n1' });
  await waitFor(() => fromDevice[0]?.t === 'hello');
  toDevice({ t: 'welcome', secret: SECRET });

  // The host sends its own chrome (what an agent turn does).
  toDevice({ t: 'state', rev: 1, plugins: { studio: hash('v1') } });
  toDevice(codeMsg('v1'));
  expect(await waitFor(() => title() === 'Workouts v1')).toBe(true);

  // Undo to `init`: the state has no plugins at all. The kept chrome stays loaded, but the built-in
  // one comes back, so the screen is not the Remix version the user undid.
  toDevice({ t: 'state', rev: 2, plugins: {} });
  expect(await waitFor(() => title() === 'Built-in chrome')).toBe(true);
  expect(restarted).toEqual(['studio']);
  expect(await waitFor(() => fromDevice.some((m) => m.t === 'applied' && m.rev === 2 && m.results.studio?.hash === 'builtin'))).toBe(true);

  // Already the built-in: another empty state does not restart it again.
  toDevice({ t: 'state', rev: 3, plugins: {} });
  expect(await waitFor(() => fromDevice.some((m) => m.t === 'applied' && m.rev === 3))).toBe(true);
  expect(restarted).toEqual(['studio']);
  expect(title()).toBe('Built-in chrome');

  client.close();
  r.unmount();
});

