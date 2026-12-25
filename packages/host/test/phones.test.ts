// The list of paired phones: what a phone is called, when it was last connected, removing one, and
// pairing codes that stop working.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, afterEach, expect, it, vi } from 'vitest';
import { sign } from '../src/crypto.ts';
import { createHost, type Host, type HostOptions } from '../src/host.ts';
import { makeProject, memoryStore, recordEvents, removeProjects, sleep, startPhone, waitFor, type PhoneOptions } from './helpers.ts';

const hosts: Host[] = [];
const phones: ReturnType<typeof startPhone>[] = [];
afterEach(async () => {
  for (const p of phones.splice(0)) p.stop();
  for (const h of hosts.splice(0)) await h.close();
});
afterAll(removeProjects);

async function start(options: Partial<HostOptions> = {}) {
  const host = await createHost({ dir: makeProject().dir, ...options });
  hosts.push(host);
  return host;
}
function connect(host: Host, options: PhoneOptions = {}, token: string | undefined = host.pairing().token) {
  const phone = startPhone(options);
  phones.push(phone);
  phone.client.connect(host.pairing().url, token);
  return phone;
}
const saved = (host: Host) => JSON.parse(readFileSync(join(host.dir, '.shapeshift', 'devices.json'), 'utf8'));

it('lists the phones by name, with when they were last connected', async () => {
  const host = await start();
  const events = recordEvents(host);
  const phone = connect(host, { name: '  Pixel\n9 ' + 'x'.repeat(100) });
  connect(host, { deviceId: 'phone-2' });
  expect(await waitFor(() => host.phones().filter((p) => p.connected).length === 2)).toBe(true);
  const [one, two] = host.phones();
  expect(one!.id === 'phone-1' ? one : two).toMatchObject({ name: expect.stringMatching(/^Pixel 9 x{32}$/), connected: true });
  expect(one!.id === 'phone-1' ? two : one).toMatchObject({ id: 'phone-2', name: null });
  phone.stop();
  expect(await waitFor(() => !host.phones().find((p) => p.id === 'phone-1')!.connected)).toBe(true);
  const gone = host.phones().find((p) => p.id === 'phone-1')!;
  expect(Math.abs(Date.now() - gone.seenAt!)).toBeLessThan(2000);
  expect(saved(host)['phone-1'].seenAt).toBe(new Date(gone.seenAt!).toISOString());
  expect(events.filter((e) => e.t === 'phone').map((e) => e.deviceId).sort()).toEqual(['phone-1', 'phone-1', 'phone-2']);
});

it('reads the phones of a host from before names and last use', async () => {
  const { dir } = makeProject();
  const first = await start({ dir });
  await first.close();
  hosts.length = 0;
  writeFileSync(join(dir, '.shapeshift', 'devices.json'), JSON.stringify({ old: { secret: 's', pairedAt: '2026-10-01T10:00:00.000Z' } }));
  const host = await start({ dir });
  expect(host.phones()).toEqual([{ id: 'old', name: null, pairedAt: Date.parse('2026-10-01T10:00:00.000Z'), seenAt: null, connected: false }]);
});

it('a removed phone is cut off, ignored and refused, and can pair again', async () => {
  const host = await start();
  const store = memoryStore();
  const phone = connect(host, { store });
  expect(await waitFor(() => phone.client.status.state === 'connected')).toBe(true);
  // What it sent just before it was removed still arrives: the host must not act on it, nor crash.
  let chats = 0;
  host.onChat = () => chats++;
  for (let i = 0; i < 50; i++) phone.client.chat('late ' + i);
  expect(host.removePhone('phone-1')).toBe(true);
  expect(host.removePhone('phone-1')).toBe(false);
  expect(host.phones()).toEqual([]);
  expect(host.connected()).toEqual([]);
  expect(await waitFor(() => phone.client.status.state === 'rejected', 5000)).toBe(true); // it reconnected with its old secret
  expect(chats).toBe(0);
  expect(saved(host)).toEqual({});
  phone.client.connect(host.pairing().url, host.pairing().token);
  expect(await waitFor(() => host.phones()[0]?.connected)).toBe(true);
});

it('a pairing code stops working', async () => {
  const host = await start({ pairingMs: 60 });
  const { token } = host.pairing();
  await sleep(90);
  const late = startPhone();
  phones.push(late);
  late.client.connect(`ws://127.0.0.1:${host.port}`, token); // no new code in between: that clears old ones
  expect(await waitFor(() => late.client.status.state === 'rejected')).toBe(true);
  expect(late.client.status.rejected).toMatchObject({ reason: 'auth' });
  const inTime = connect(host, { deviceId: 'phone-2' });
  expect(await waitFor(() => inTime.client.status.state === 'connected')).toBe(true);
});

it('a phone that names itself after something every object has is refused like any stranger', async () => {
  const host = await start();
  for (const id of ['constructor', '__proto__', 'toString']) {
    const sock = new WebSocket(host.pairing().url);
    const got: { t: string; nonce?: string; reason?: string }[] = [];
    sock.onmessage = (ev) => got.push(JSON.parse(String(ev.data)));
    await waitFor(() => got[0]);
    const mac = sign('undefined', `hello:${got[0]!.nonce}:${id}`);
    sock.send(JSON.stringify({ t: 'hello', v: 1, deviceId: id, fingerprint: { runtime: 'studio-0.1' }, have: [], auth: { mac } }));
    expect(await waitFor(() => got[1])).toBe(true);
    expect(got[1]).toMatchObject({ t: 'reject', reason: 'auth' });
  }
  expect(host.phones()).toEqual([]);
  expect(existsSync(join(host.dir, '.shapeshift', 'devices.json'))).toBe(false);
});

it('a phone removed while its messages are being read has no more of them handled', async () => {
  const host = await start();
  const phone = connect(host);
  expect(await waitFor(() => phone.client.status.state === 'connected')).toBe(true);
  let chats = 0;
  host.onChat = () => {
    chats++;
    host.removePhone('phone-1');
  };
  for (let i = 0; i < 50; i++) phone.client.chat('message ' + i); // they arrive in one go
  expect(await waitFor(() => phone.client.status.state === 'rejected', 5000)).toBe(true);
  expect(chats).toBe(1);
});

it('saves when a phone was last seen: as it connects, as it leaves and as the host stops', async () => {
  const host = await start();
  const at = (id: string) => Date.parse(saved(host)[id]?.seenAt);
  const before = Date.now();
  const phone = connect(host);
  connect(host, { deviceId: 'phone-2' });
  expect(await waitFor(() => host.connected().length === 2)).toBe(true);
  const connected = at('phone-1');
  expect(connected).toBeGreaterThanOrEqual(before);
  await sleep(30);
  const now = Date.now();
  expect(host.phones()[0]!.seenAt).toBeGreaterThanOrEqual(now); // still there, so: now
  phone.stop();
  expect(await waitFor(() => host.connected().length === 1)).toBe(true);
  expect(at('phone-1')).toBeGreaterThanOrEqual(now);
  await sleep(30);
  const stopping = Date.now();
  const events = recordEvents(host);
  await host.close();
  hosts.length = 0;
  expect(at('phone-2')).toBeGreaterThanOrEqual(stopping);
  await sleep(50);
  expect(events).toEqual([]); // closing is not a phone leaving
});

it('a pairing code works once', async () => {
  const host = await start();
  const { token } = host.pairing();
  const first = connect(host, {}, token);
  expect(await waitFor(() => first.client.status.state === 'connected')).toBe(true);
  const second = connect(host, { deviceId: 'phone-2' }, token);
  expect(await waitFor(() => second.client.status.state === 'rejected')).toBe(true);
});

it('a pairing code works for five minutes, unless told otherwise', async () => {
  const host = await start();
  const { url } = host.pairing();
  const early = host.pairing().token;
  const late = host.pairing().token;
  const t0 = Date.now();
  const clock = vi.spyOn(Date, 'now');
  const pairAt = async (ms: number, deviceId: string, token: string) => {
    clock.mockReturnValue(t0 + ms);
    const sock = new WebSocket(url);
    const got: { t: string }[] = [];
    sock.onmessage = (ev) => got.push(JSON.parse(String(ev.data)));
    // Not waitFor(): the clock stands still.
    for (let i = 0; i < 200 && !got.length; i++) await sleep(10);
    sock.send(JSON.stringify({ t: 'hello', v: 1, deviceId, fingerprint: { runtime: 'studio-0.1' }, have: [], auth: { pairToken: token } }));
    for (let i = 0; i < 200 && got.length < 2; i++) await sleep(10);
    sock.close();
    return got[1]?.t;
  };
  try {
    expect(await pairAt(4 * 60_000 + 50_000, 'a', early)).toBe('welcome');
    expect(await pairAt(5 * 60_000 + 10_000, 'b', late)).toBe('reject');
  } finally {
    clock.mockRestore();
  }
});
