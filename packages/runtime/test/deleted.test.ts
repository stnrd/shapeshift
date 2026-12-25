// A project deleted on the host: when the phone lets go of its data. With a scripted host.
import type { HostMessage } from '@shapeshift/protocol';
import { expect, it } from 'vitest';
import { contentHash, createDeviceClient, sign, type Socket } from '../src';
import { boot, plugin, waitFor } from './helpers';

const SECRET = 'a'.repeat(64);
const settle = () => new Promise((r) => setTimeout(r, 30));

async function connected(o: { onCommands?: (n: string[]) => void; onFeatures?: (n: string[]) => void } = {}) {
  const { rt, r } = await boot();
  const kv = new Map<string, string>();
  const deleted: string[] = [];
  let socket!: Socket;
  const client = createDeviceClient({
    loader: rt.loader,
    deviceId: 'test-1',
    healthMs: 20,
    fingerprint: {},
    store: { get: async (k) => kv.get(k), set: async (k, v) => void kv.set(k, v) },
    connect: () => (socket = { readyState: 1, send() {}, close() {}, onmessage: null, onclose: null, onerror: null }),
    onProjectDeleted: (p) => void deleted.push(p),
    ...o,
  });
  client.connect('mem://host', 'TOKEN');
  await waitFor(() => socket);
  const host = (msg: HostMessage) => socket.onmessage!({ data: JSON.stringify(msg) });
  host({ t: 'welcome', secret: SECRET });
  return { host, deleted, stop: () => (client.close(), r.unmount()) };
}

it('keeps the data of the project it shows until it shows another one, and deletes it once', async () => {
  const p = await connected();
  const code = plugin(`function Home() { return h(Text, null, 'x'); }`);
  const hash = contentHash(code);
  p.host({ t: 'state', rev: 1, project: 'a', plugins: {} });
  await settle();
  p.host({ t: 'projects-deleted', ids: ['a', 'b'] });
  await settle();
  expect(p.deleted).toEqual(['b']);
  // The next project's code is still on its way: 'a' is what the phone shows.
  p.host({ t: 'state', rev: 2, project: 'c', plugins: { home: hash } });
  await settle();
  expect(p.deleted).toEqual(['b']);
  p.host({ t: 'code', hash, code, mac: sign(SECRET, 'code:' + hash) });
  expect(await waitFor(() => p.deleted.includes('a'))).toBe(true);
  p.host({ t: 'state', rev: 3, project: 'c', plugins: {} });
  await settle();
  expect(p.deleted).toEqual(['b', 'a']);
  p.stop();
});

it('takes only names for commands and features, from any host', async () => {
  const seen: string[][] = [];
  const p = await connected({ onCommands: (n) => seen.push(n), onFeatures: (n) => seen.push(n) });
  p.host({ t: 'welcome', commands: ['clear', 7], features: 'rollback' } as unknown as HostMessage);
  await settle();
  expect(seen).toEqual([[], [], ['clear'], []]);
  p.stop();
});
