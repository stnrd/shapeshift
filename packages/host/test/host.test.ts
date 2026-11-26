// Host end to end: agent turn -> checkpoint (git) -> compile -> WebSocket -> phone hot swap, plus
// auto-rollback, host rollback/redo, reconnect, offline boot and the security checks. Host and
// phone run in one process but only talk over a real localhost WebSocket.
// Ported from the spike's test/e2e.mjs.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { olderSide, PROTOCOL } from '@shapeshift/protocol';
import { sign } from '../src/crypto.ts';
import { createHost, type Host, type HostEvent } from '../src/host.ts';
import { makeProject, memoryStore, quietConsoleError, recordEvents, removeProjects, sleep, startPhone, waitFor } from './helpers.ts';

const fingerprint = { runtime: 'studio-0.1', rn: '0.88.1', hermes: '260318099.0.5', native: 'fake-haptics@14.0.0' };
const ws = makeProject({ name: 'demo', fingerprint, nativeManifest: { 'fake-haptics': '14.0.0' } });
const store = memoryStore(); // the phone's storage; survives "app restarts"
const committed = () => JSON.parse(store.kv.get('committed') ?? '{}') as Record<string, string>;
const turn = (n: number, prompt: string) => host.checkpoint({ turn: n, prompt, session: 'claude-agent-sdk:sess-A', message: `msg-${n}` });

let host: Host;
let deviceLog: HostEvent[];
let pairing: { url: string; token: string };
let app: ReturnType<typeof startPhone>;
let restore: () => void;
const cp: Record<number, Awaited<ReturnType<Host['checkpoint']>>> = {};

beforeAll(async () => {
  restore = quietConsoleError(/agent wrote a bug|The above error|react-test-renderer is deprecated/); // the crash is on purpose
  host = await createHost({ dir: ws.dir });
  deviceLog = recordEvents(host);
  pairing = host.pairing();
  app = startPhone({ fingerprint, store });
});
afterAll(() => {
  restore();
  removeProjects();
});

describe('turns, crashes and checkpoints', () => {
  it('pairs with the one-time token and gets a secret', async () => {
    app.client.connect(pairing.url, pairing.token);
    expect(await waitFor(() => app.client.status.state === 'connected' && store.kv.get('secret'))).toBe(true);
  });

  it('turn 1: compiled, committed and rendered on the phone, then last-known-good', async () => {
    ws.copy('workouts', 'plugins/workouts-v1.tsx');
    cp[1] = await turn(1, 'add a workouts screen');
    expect(await waitFor(() => app.title() === 'Workouts v1')).toBe(true);
    expect(await waitFor(() => committed().workouts === cp[1]!.lock.workouts)).toBe(true);
  });

  it('turn 2: hot swapped to v2', async () => {
    ws.copy('workouts', 'plugins/workouts-v2.tsx');
    cp[2] = await turn(2, 'rename to v2');
    expect(await waitFor(() => app.title() === 'Workouts v2')).toBe(true);
    await waitFor(() => committed().workouts === cp[2]!.lock.workouts);
  });

  it('turn 3: a render crash rolls the phone back to v2 and the host gets the error', async () => {
    ws.copy('workouts', 'plugins/workouts-broken.tsx');
    cp[3] = await turn(3, 'make it fancy');
    expect(await waitFor(() => deviceLog.some((e) => e.t === 'event' && e.type === 'rolled-back' && e.hash === cp[2]!.lock.workouts))).toBe(true);
    expect(app.title()).toBe('Workouts v2');
    const crash = deviceLog.find((e) => e.t === 'event' && e.type === 'render-error');
    expect(crash).toMatchObject({ error: 'agent wrote a bug', hash: cp[3]!.lock.workouts });
  });

  it('turn 4: a compile error goes to the agent and the lock keeps the previous version', async () => {
    ws.copy('workouts', 'plugins/metro-rejects.tsx');
    cp[4] = await turn(4, 'use a static block');
    expect(cp[4]!.errors.workouts).toBeDefined();
    expect(cp[4]!.lock.workouts).toBe(cp[3]!.lock.workouts);
    await sleep(100);
    expect(app.title()).toBe('Workouts v2');
  });

  it('keeps one checkpoint per turn, with the conversation in the trailers', () => {
    const cps = host.checkpoints();
    expect(cps.slice(0, 4).map((c) => c.turn)).toEqual(['4', '3', '2', '1']);
    expect(cps[3]).toMatchObject({ session: 'claude-agent-sdk:sess-A', message: 'msg-1' });
  });

  it('rollback to turn 1: no recompile, no code sent, files and conversation pointer restored, as a new commit', async () => {
    const before = { compiles: host.stats.compiles, codeSent: host.stats.codeSent, checkpoints: host.checkpoints().length };
    const rb = await host.rollback(cp[1]!.commit);
    expect(await waitFor(() => app.title() === 'Workouts v1')).toBe(true);
    expect(host.stats.compiles).toBe(before.compiles);
    expect(host.stats.codeSent).toBe(before.codeSent);
    expect(readFileSync(join(ws.dir, 'plugins/workouts/index.tsx'), 'utf8')).toContain('Workouts v1');
    expect(rb.conversation).toMatchObject({ message: 'msg-1', session: 'claude-agent-sdk:sess-A' });
    expect(host.checkpoints()[0]!['rollback-to']).toBe(cp[1]!.commit);
    expect(host.checkpoints()).toHaveLength(before.checkpoints + 1);
  });

  it('redo is a rollback forward', async () => {
    await host.rollback(cp[2]!.commit);
    expect(await waitFor(() => app.title() === 'Workouts v2')).toBe(true);
  });

  it('rolling back to a broken checkpoint retries it; the phone falls back again', async () => {
    await host.rollback(cp[3]!.commit);
    expect(await waitFor(() => deviceLog.filter((e) => e.t === 'event' && e.type === 'render-error').length === 2)).toBe(true);
    expect(await waitFor(() => app.title() === 'Workouts v2')).toBe(true);
    await host.rollback(cp[2]!.commit);
    await waitFor(() => committed().workouts === cp[2]!.lock.workouts);
  });
});

describe('offline, restarts and security', () => {
  it('reconnect: the phone converges on the latest checkpoint and only fetches what it lacks', async () => {
    app.client.close();
    await waitFor(() => app.client.status.state === 'disconnected');
    ws.copy('toolbar', 'plugins/toolbar.tsx');
    ws.copy('workouts', 'plugins/workouts-v1.tsx');
    cp[5] = await turn(5, 'add toolbar, back to v1 title');
    const sent = host.stats.codeSent;
    app.client.connect();
    expect(await waitFor(() => app.title() === 'Workouts v1' && app.rt.loader.current.has('toolbar'))).toBe(true);
    expect(host.stats.codeSent - sent).toBe(1);
    await waitFor(() => committed().toolbar === cp[5]!.lock.toolbar);
  });

  let host2: Host;
  let deviceLog2: HostEvent[];
  let app2: ReturnType<typeof startPhone>;

  it('app restart while the host is down: runs the last committed plugins from the cache', async () => {
    app.stop();
    await host.close();
    app2 = startPhone({ fingerprint, store });
    const booted = await app2.client.boot();
    await sleep(20);
    expect(app2.title()).toBe('Workouts v1');
    expect(booted.sort()).toEqual(['toolbar', 'workouts']);
  });

  it('restarted host: the phone signs in with its stored secret and downloads nothing', async () => {
    host2 = await createHost({ dir: ws.dir });
    deviceLog2 = recordEvents(host2);
    app2.client.connect(host2.pairing().url);
    expect(await waitFor(() => app2.client.status.state === 'connected')).toBe(true);
    expect(await waitFor(() => deviceLog2.some((e) => e.t === 'applied'))).toBe(true);
    expect(host2.stats.codeSent).toBe(0);
  });

  it('a wrong secret is rejected', async () => {
    const bad = startPhone({ fingerprint, store: { get: async (k) => (k === 'secret' ? 'f'.repeat(64) : undefined), set: async () => {} } });
    bad.client.connect(host2.pairing().url);
    expect(await waitFor(() => bad.client.status.rejected?.reason === 'auth')).toBe(true);
    bad.stop();
  });

  it('a pairing token works once', async () => {
    const reuse = startPhone({ fingerprint, deviceId: 'phone-2', store: memoryStore() });
    reuse.client.connect(host2.pairing().url, pairing.token);
    expect(await waitFor(() => reuse.client.status.rejected?.reason === 'auth')).toBe(true);
    reuse.stop();
  });

  it('a Studio binary with other native modules is rejected (fingerprint)', async () => {
    const old = startPhone({ fingerprint: { ...fingerprint, native: 'fake-haptics@13.0.0' }, deviceId: 'phone-3', store: memoryStore() });
    const p = host2.pairing();
    old.client.connect(p.url, p.token);
    expect(await waitFor(() => old.client.status.rejected?.reason === 'fingerprint')).toBe(true);
    old.stop();
  });

  it('a phone that speaks another protocol version is rejected, with the versions this host speaks', async () => {
    const hello = (v: unknown) =>
      new Promise<Record<string, unknown>>((resolve) => {
        const sock = new WebSocket(host2.pairing().url);
        sock.onmessage = (e) => {
          const msg = JSON.parse(String(e.data));
          if (msg.t === 'challenge') sock.send(JSON.stringify({ t: 'hello', v, deviceId: 'phone-x', fingerprint, have: [], auth: { pairToken: 'x' } }));
          else resolve(msg);
        };
      });
    for (const v of [PROTOCOL + 1, PROTOCOL - 1, undefined]) expect(await hello(v)).toEqual({ t: 'reject', reason: 'protocol', supported: [PROTOCOL] });
  });

  it('olderSide: a newer phone needs a newer host, anything else a newer app', () => {
    expect(olderSide(2, [1])).toBe('host');
    expect(olderSide(1, [2])).toBe('app');
    expect(olderSide(1, [1, 2])).toBe('app');
    expect(olderSide(undefined, [1])).toBe('app');
    expect(olderSide('2', [1])).toBe('app');
    expect(olderSide(2, [])).toBe('app');
  });

  it('tampered code (hash mismatch) and a bad MAC are refused and reported', async () => {
    host2._send('phone-1', { t: 'code', hash: 'deadbeefdeadbeef', code: 'module.exports = 1', mac: 'x' });
    const code = readFileSync(join(ws.dir, '.shapeshift/cache', cp[1]!.lock.workouts + '.js'), 'utf8');
    host2._send('phone-1', { t: 'code', hash: cp[1]!.lock.workouts!, code, mac: '0'.repeat(64) });
    const rejected = () => deviceLog2.filter((e) => e.t === 'event' && e.type === 'code-rejected').map((e) => (e as { reason?: string }).reason);
    expect(await waitFor(() => app2.client.status.codeRejected === 2)).toBe(true);
    // The phone's reports are still on their way to the host.
    expect(await waitFor(() => rejected().length === 2)).toBe(true);
    expect(rejected()).toEqual(['hash-mismatch', 'bad-mac']);
  });

  it('a paired device cannot read files outside the code cache', async () => {
    // Signed in as phone-1 by hand, asking for a path instead of a content hash.
    const sock = new WebSocket(host2.pairing().url);
    const got: { t: string; nonce?: string }[] = [];
    sock.onmessage = (ev) => got.push(JSON.parse(String(ev.data)));
    await waitFor(() => got[0]?.t === 'challenge');
    const mac = sign(store.kv.get('secret')!, `hello:${got[0]!.nonce}:phone-1`);
    sock.send(JSON.stringify({ t: 'hello', v: 1, deviceId: 'phone-1', fingerprint, have: [], auth: { mac }, chatSeq: 0 }));
    expect(await waitFor(() => got.some((m) => m.t === 'welcome'))).toBe(true);
    expect(got.find((m) => m.t === 'welcome')).toMatchObject({ busy: false }); // no agent turn running
    writeFileSync(join(ws.dir, 'outside.js'), 'secret');
    const sent = host2.stats.codeSent;
    sock.send(JSON.stringify({ t: 'need', hashes: ['../../outside'] }));
    await sleep(150);
    expect(host2.stats.codeSent).toBe(sent);
    expect(got.some((m) => m.t === 'code')).toBe(false);
    sock.close();
    app2.stop();
    await host2.close();
  });
});
