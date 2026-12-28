// What `shapeshift serve` adds, with a scripted agent (no LLM):
//   - pre-checks run inside the chat turn: a plugin with a raw-text bug is held back (the phone
//     keeps the previous version), the problem goes to the agent, the fix is pushed
//   - undo from the phone rolls back the whole last turn (incl. fix rounds); undo again = redo
//   - chat catch-up: a device that reconnects gets the conversation as a snapshot
//   - heartbeat: the host pings, the device answers; a device that hears nothing reconnects on its
//     own, and the host drops a device that stops answering
//   - wake(): reconnect immediately instead of after the backoff
// Ported from the spike's test/serve.mjs.
import { createDeviceClient, createRuntime } from '@shapeshift/runtime';
import * as cordis from 'cordis';
import { existsSync, readFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import React from 'react';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { WebSocketServer } from 'ws';
import { createChat, type Chat } from '../src/chat.ts';
import { createHost, type Host } from '../src/host.ts';
import { createEngine } from '@shapeshift/engine';
import { reactNative } from '@shapeshift/target-react-native';
import { fakeBackend, makeProject, memoryStore, quietConsoleError, removeProjects, sleep, startPhone, waitFor } from './helpers.ts';

const screen = (title: string) => `import { Text, View } from 'react-native'
function Home() { return <View><Text>${title}</Text></View> }
export default { name: 'home', inject: ['ui'], apply(ctx: any) { ctx.ui.screen('home', Home) } }`;
const rawText = (title: string) => `import { Text, View } from 'react-native'
function Home() { return <View><Text>${title}</Text>{'oops raw'}</View> }
export default { name: 'home', inject: ['ui'], apply(ctx: any) { ctx.ui.screen('home', Home) } }`;

const ws = makeProject();
const write = (src: string) => () => ws.write('home', src);
const backend = fakeBackend([
  write(screen('v1')), // turn 1
  write(rawText('v2')), // turn 2: raw text outside <Text>: caught by the pre-check, held back
  write(screen('v2')), //   fix 1
]);

let host: Host;
let chat: Chat;
let phone: ReturnType<typeof startPhone>;
let url: string;
let restore: () => void;

beforeAll(async () => {
  restore = quietConsoleError(/react-test-renderer is deprecated|The above error/);
  host = await createHost({ dir: ws.dir, heartbeatMs: 150, publicUrl: 'ws://localhost:9999' });
  chat = createChat({ host, backend, deviceWaitMs: 600, build: (dir) => createEngine({ target: reactNative }).build({ dir }) });
  chat.attach();
  phone = startPhone({ healthMs: 100, deadMs: 600, rn: { View: 'View', Text: 'Text' } });
  url = `ws://127.0.0.1:${host.port}`;
}, 120_000);
afterAll(async () => {
  phone.stop();
  await host.close();
  restore();
  removeProjects();
});

const turnEnd = (n: number) => phone.chat.find((m) => m.type === 'turn-end' && m.turn === n);

describe('chat turns from the phone', () => {
  it('the pairing code carries the public url, and the phone pairs', async () => {
    const p = host.pairing();
    expect(p.url).toBe('ws://localhost:9999');
    phone.client.connect(url, p.token);
    expect(await waitFor(() => phone.client.status.state === 'connected')).toBe(true);
  });

  it('turn 1 renders, and the phone saw "working" and "checking"', async () => {
    phone.client.chat('make a home screen');
    expect(await waitFor(() => /v1/.test(phone.text()), 30_000)).toBe(true);
    await waitFor(() => turnEnd(1));
    for (const phase of ['working', 'checking']) expect(phone.chat.some((m) => m.type === 'status' && m.phase === phase)).toBe(true);
  });

  it('turn 2: the pre-check holds the raw-text bug back, the agent fixes it, only the fix reaches the phone', async () => {
    const sentBefore = host.stats.codeSent;
    phone.client.chat('change it to v2');
    expect(await waitFor(() => turnEnd(2), 30_000)).toBe(true);
    expect(backend.prompts[2]).toMatch(/raw-text/);
    expect(backend.prompts[2]).toMatch(/Shapeshift checks/);
    expect(phone.chat.some((m) => m.type === 'status' && m.phase === 'fixing' && m.turn === 2)).toBe(true);
    expect(host.stats.codeSent - sentBefore).toBe(1);
    expect(turnEnd(2)?.fixes).toBe(1);
    expect(host.stats.compiles).toBe(0); // the phone gets the code that was checked, not a second compile of it
    expect(await waitFor(() => /v2/.test(phone.text()) && !/oops/.test(phone.text()))).toBe(true);
  });

  it('undo from the phone goes back to v1 (the whole turn); undo again is redo', async () => {
    phone.client.undo();
    expect(await waitFor(() => /v1/.test(phone.text()))).toBe(true);
    expect(await waitFor(() => phone.chat.some((m) => m.type === 'rolled-back'))).toBe(true);
    await sleep(200);
    phone.client.undo();
    expect(await waitFor(() => /v2/.test(phone.text()))).toBe(true);
  });

  it('/reset on the phone removes every plugin from the project and the phone; undo brings them back', async () => {
    await sleep(200);
    phone.client.reset();
    expect(await waitFor(() => host.checkpoints()[0]?.reset === 'true')).toBe(true);
    expect(existsSync(join(ws.dir, 'plugins', 'home'))).toBe(false);
    expect(JSON.parse(readFileSync(join(ws.dir, 'plugins.lock.json'), 'utf8'))).toEqual({});
    expect(host.checkpoints()[0]!.reset).toBe('true');
    expect(chat.sessionId).toBeNull();
    expect(await waitFor(() => !/v2/.test(phone.text()))).toBe(true);
    expect(await waitFor(() => phone.chat.some((m) => m.type === 'status' && m.phase === 'reset'))).toBe(true);
    phone.client.undo();
    expect(await waitFor(() => /v2/.test(phone.text()))).toBe(true);
  });
});

describe('connection', () => {
  it('a reconnecting phone gets the conversation as a snapshot; live events it missed are gone', async () => {
    phone.client.close();
    await waitFor(() => phone.client.status.state === 'disconnected');
    host.broadcast({ t: 'chat', type: 'text', turn: 99, delta: 'missed while offline' });
    const chatBefore = phone.chat.length;
    const snapshotsBefore = phone.snapshots.length;
    phone.client.connect();
    expect(await waitFor(() => phone.snapshots.length > snapshotsBefore)).toBe(true);
    expect(phone.snapshots.at(-1)).toEqual({ t: 'chat-snapshot', entries: [...chat.entries] });
    await sleep(300);
    expect(phone.chat.length).toBe(chatBefore);
    expect(phone.snapshots.length).toBe(snapshotsBefore + 1);
  });

  it('device side: a silent host is detected and the phone reconnects by itself', async () => {
    const silent = new WebSocketServer({ port: 0, host: '127.0.0.1' });
    await new Promise((r) => silent.once('listening', r));
    let connections = 0;
    silent.on('connection', () => connections++);
    const lonely = createDeviceClient({
      loader: createRuntime({ React, cordis }).loader,
      deviceId: 'phone-2',
      fingerprint: { runtime: 'studio-0.1' },
      deadMs: 300,
      store: memoryStore(),
      connect: (u) => new WebSocket(u),
    });
    lonely.connect(`ws://127.0.0.1:${(silent.address() as AddressInfo).port}`, 'x');
    expect(await waitFor(() => connections >= 2, 3000)).toBe(true);
    lonely.close();
    await new Promise((r) => silent.close(r));
  });

  it('host side: a connection that stops answering pings is dropped after 3 missed heartbeats', async () => {
    const raw = new WebSocket(url);
    await new Promise((r) => (raw.onmessage = r)); // never sends hello or pong
    let dropped = false;
    raw.onclose = () => (dropped = true);
    expect(await waitFor(() => dropped, 2000)).toBe(true);
  });

  it('wake() while connected and healthy does nothing; status changes are reported', async () => {
    phone.client.close();
    await waitFor(() => phone.client.status.state === 'disconnected');
    phone.client.connect();
    await waitFor(() => phone.client.status.state === 'connected');
    phone.client.wake();
    expect(phone.client.status.state).toBe('connected');
    expect(phone.statuses).toEqual(expect.arrayContaining(['connecting', 'connected', 'disconnected']));
  });
});

it('pushes a change without the checks when they fail to run', async () => {
  const p = makeProject();
  const h = await createHost({ dir: p.dir });
  const log: string[] = [];
  const c = createChat({
    host: h,
    backend: fakeBackend([() => p.write('home', screen('v1'))]),
    build: async () => {
      throw new Error('no worker');
    },
    log: (m) => log.push(m),
  });
  const r = await c.send('make a home screen');
  expect(r).toMatchObject({ outcome: 'succeeded', errors: {}, held: [] });
  expect(r?.lock.home).toMatch(/^[0-9a-f]{16}$/);
  expect(log.join('\n')).toMatch(/precheck failed to run.*no worker/);
  await h.close();
});
