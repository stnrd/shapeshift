// startHost() (serve.ts), the host as a program drives it: with fake-pi as the coding agent and a
// phone connected. cli.test.ts covers the same through the terminal.
import { NATIVE_MODULES, ROOT, STUDIO_FINGERPRINT } from '@shapeshift/protocol';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { readHistory } from '../src/checkpoints.ts';
import { nativeModulesOf, startHost, type RunningEvent, type RunningHost, type StartOptions } from '../src/serve.ts';
import { fixture, memoryStore, startPhone, waitFor, type PhoneOptions } from './helpers.ts';

const screen = (title: string) => `import { Text } from 'react-native'
function Home() { return <Text testID="title">${title}</Text> }
export default { name: 'home', inject: ['ui'], apply(ctx: any) { ctx.ui.screen('home', Home) } }`;

let home: string;
let events: RunningEvent[];
const hosts: RunningHost[] = [];
const phones: ReturnType<typeof startPhone>[] = [];
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'shapeshift-running-'));
  events = [];
});
afterEach(async () => {
  for (const p of phones.splice(0)) p.stop();
  for (const h of hosts.splice(0)) await h.close();
  rmSync(home, { recursive: true, force: true });
});

async function start(options: StartOptions = {}) {
  // port 0: any free one; pairing() then says which.
  const h = await startHost({ home, port: 0, publicUrl: '', agent: 'pi', agentBin: fixture('fake-pi.mjs'), precheck: false, ...options });
  hosts.push(h);
  h.on((e) => events.push(e));
  return h;
}
async function connect(h: RunningHost, options: PhoneOptions = {}) {
  const phone = startPhone({ fingerprint: STUDIO_FINGERPRINT, ...options, healthMs: 20, rn: { Text: 'Text' } });
  phones.push(phone);
  phone.client.connect(`ws://127.0.0.1:${h.port}`, h.pairing().token);
  expect(await waitFor(() => phone.client.status.state === 'connected')).toBe(true);
  return phone;
}
/** One agent turn that leaves the app showing `title`. */
async function make(h: RunningHost, phone: ReturnType<typeof startPhone>, title: string) {
  const dir = join(h.dir, 'plugins', 'home');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'index.tsx'), screen(title));
  const ends = () => events.filter((e) => e.type === 'chat' && e.event.type === 'turn-end').length;
  const n = ends();
  phone.client.chat('make ' + title);
  expect(await waitFor(() => ends() > n && phone.title() === title && !h.status().busy, 20_000)).toBe(true);
}
/** Whether the phone has a saved count in a project that isn't the one it shows. */
function keepsData(phone: ReturnType<typeof startPhone>, project: string) {
  const { data } = phone.rt;
  const shown = data.scope!;
  data.setScope(project);
  const kept = data.record('count') !== null;
  data.setScope(shown);
  return kept;
}
const types = () => events.map((e) => e.type).filter((t) => t !== 'chat' && t !== 'device');

it('makes, opens and renames projects, and tells what changed', async () => {
  const h = await start();
  const [first] = h.projects();
  expect(first).toMatchObject({ name: 'My app', changedAt: expect.any(Number) });
  expect(h.status()).toEqual({ active: first!.id, busy: false, phones: 0 });
  const snake = await h.createProject('Snake');
  expect(h.status().active).toBe(snake.id);
  expect(types()).toEqual(['projects', 'project']);
  await h.openProject(snake.id); // already open: nothing happens
  h.renameProject(first!.id, 'Home');
  expect(h.projects().map((p) => p.name)).toEqual(['Home', 'Snake']);
  expect(types()).toEqual(['projects', 'project', 'projects']);
  await expect(h.openProject('nope')).rejects.toMatchObject({ name: 'HostError', code: 'not-found' });
  expect(() => h.renameProject(first!.id, ' ')).toThrow(expect.objectContaining({ code: 'invalid' }));
  expect(() => h.findProject('nope')).toThrow(expect.objectContaining({ code: 'not-found' }));
});

it('gives the history of a project that is not open, and opens it at a checkpoint', async () => {
  const h = await start();
  const phone = await connect(h);
  const first = h.status().active;
  await make(h, phone, 'one');
  await make(h, phone, 'two');
  expect(events).toContainEqual({ type: 'history', project: first });
  const open = h.history(first);
  expect(open.checkpoints).toHaveLength(2);
  const second = await h.createProject('Second');
  expect(h.history(first)).toEqual(open); // read from its folder now
  expect(h.history(second.id)).toEqual({ checkpoints: [], current: ROOT, undo: null });
  expect(h.projects()[0]!.changedAt).toBe(open.checkpoints[1]!.at);

  await expect(h.goTo(first, 'nope')).rejects.toMatchObject({ code: 'not-found' });
  expect(h.status().active).toBe(second.id); // it didn't open the project for nothing
  await h.goTo(first, open.checkpoints[0]!.id);
  expect(h.status().active).toBe(first);
  expect(await waitFor(() => phone.title() === 'one')).toBe(true);
  expect(h.history(first)).toMatchObject({ current: open.checkpoints[0]!.id, undo: open.checkpoints[1]!.id });
  const { undo } = h.history(first);
  await h.goTo(first, open.checkpoints[0]!.id); // already there: no new commit
  expect(h.history(first).undo).toBe(undo);
  await h.goTo(first, ROOT);
  expect(await waitFor(() => phone.title() === 'blank')).toBe(true);
});

it('refuses what it cannot do during a switch, and leaves no unopened project behind', async () => {
  const h = await start();
  const first = h.status().active;
  const switching = h.createProject('Second');
  expect(h.status().busy).toBe(true);
  await expect(h.createProject('Third')).rejects.toMatchObject({ code: 'busy' });
  await expect(h.openProject(first)).rejects.toMatchObject({ code: 'busy' });
  await switching;
  expect(h.projects().map((p) => p.name)).toEqual(['My app', 'Second']);
  expect(h.status().busy).toBe(false);
});

it('an agent that does not start after a switch is an error, and opening the project again retries', async () => {
  // OpenCode starts with the project; the others only at the first message.
  const bin = join(home, 'opencode.mjs');
  const starts = `#!/usr/bin/env node
import { createServer } from 'node:http';
const s = createServer((_, res) => res.writeHead(200).flushHeaders()).listen(0, '127.0.0.1', () => console.log('listening on http://127.0.0.1:' + s.address().port));
`;
  writeFileSync(bin, starts, { mode: 0o755 });
  const h = await start({ agent: 'opencode', agentBin: bin });
  writeFileSync(bin, '#!/usr/bin/env node\nprocess.exit(1)\n');
  await expect(h.createProject('Second')).rejects.toMatchObject({ code: 'agent-failed' });
  const second = h.projects()[1]!.id;
  expect(h.status()).toMatchObject({ active: second, busy: false });
  expect(() => h.reset()).toThrow(expect.objectContaining({ code: 'agent-failed' })); // not the first project's chat
  writeFileSync(bin, starts);
  await h.openProject(second);
  expect(h.reset().commit).toMatch(/^[0-9a-f]{40}$/);
}, 20_000);

it('deletes a project: its folder, its place in the list and its data on the phone', async () => {
  const h = await start();
  const phone = await connect(h);
  const first = h.status().active;
  await make(h, phone, 'first');
  phone.rt.data.open('count', { initial: 0 }).set(1);
  const second = await h.createProject('Second');
  const third = await h.createProject('Third');
  expect(await waitFor(() => phone.rt.data.scope === third.id)).toBe(true);
  phone.rt.data.open('count', { initial: 0 }).set(3);

  await h.deleteProject(second.id); // not the open one: nothing else changes
  expect(h.status().active).toBe(third.id);
  expect(existsSync(second.dir)).toBe(false);
  let to = '';
  await h.deleteProject(third.id, (p) => (to = p.id));
  expect(to).toBe(first); // the one opened last that is still there
  expect(h.projects().map((p) => p.id)).toEqual([first]);
  expect(existsSync(third.dir)).toBe(false);
  expect(await waitFor(() => phone.title() === 'first' && phone.rt.data.scope === first)).toBe(true);
  expect(phone.rt.data.record('count')?.data).toBe(1);
  expect(await waitFor(() => !keepsData(phone, third.id))).toBe(true);
  await expect(h.deleteProject(third.id)).rejects.toMatchObject({ code: 'not-found' });
});

it('a phone that was away deletes the data when it connects, once it has left the project', async () => {
  const h = await start();
  const store = memoryStore();
  const gone = await h.createProject('Gone');
  const phone = await connect(h, { store });
  expect(await waitFor(() => phone.rt.data.scope === gone.id)).toBe(true);
  phone.rt.data.open('count', { initial: 0 }).set(1);
  phone.client.close();
  expect(await waitFor(() => h.status().phones === 0)).toBe(true);
  await h.deleteProject(gone.id);
  phone.client.connect();
  expect(await waitFor(() => phone.rt.data.scope === h.status().active)).toBe(true);
  expect(await waitFor(() => !keepsData(phone, gone.id))).toBe(true);
});

it('deleting the last project leaves a new, empty one', async () => {
  const h = await start();
  const only = h.projects()[0]!;
  await h.deleteProject(only.id);
  expect(h.projects()).toMatchObject([{ name: 'My app' }]);
  expect(h.status().active).not.toBe(only.id);
  expect(existsSync(only.dir)).toBe(false);
});

it('never deletes a folder outside its own, nor during a switch', async () => {
  const outside = mkdtempSync(join(tmpdir(), 'shapeshift-outside-'));
  try {
    const h1 = await start();
    const p = await h1.createProject('Mine');
    await h1.openProject(h1.projects()[0]!.id);
    const switching = h1.createProject('Next');
    await expect(h1.deleteProject(p.id)).rejects.toMatchObject({ code: 'busy' });
    await switching;
    await h1.close();
    hosts.length = 0;
    // As if someone pointed the list at a folder of their own.
    const file = join(home, 'projects.json');
    const data = JSON.parse(readFileSync(file, 'utf8'));
    const moved = join(outside, 'app');
    renameSync(p.dir, moved);
    data.list.find((x: { id: string }) => x.id === p.id).dir = moved;
    writeFileSync(file, JSON.stringify(data));
    const h2 = await start();
    await expect(h2.deleteProject(p.id)).rejects.toMatchObject({ code: 'invalid' });
    expect(existsSync(moved)).toBe(true);
    expect(h2.projects()).toHaveLength(3);
  } finally {
    rmSync(outside, { recursive: true, force: true });
  }
});

it('lists the phones and removes one', async () => {
  const h = await start();
  await connect(h, { name: 'iPhone' });
  expect(h.phones()).toMatchObject([{ id: 'phone-1', name: 'iPhone', connected: true }]);
  expect(types()).toContain('phones');
  h.removePhone('phone-1');
  expect(h.phones()).toEqual([]);
  expect(h.status().phones).toBe(0);
  expect(() => h.removePhone('phone-1')).toThrow(expect.objectContaining({ code: 'not-found' }));
});

it('accepts a listed older Studio build next to the current one, and no other', async () => {
  const [added, ...before] = Object.entries(NATIVE_MODULES);
  const older = { ...STUDIO_FINGERPRINT, native: before.map(([name, v]) => `${name}@${v}`).join(',') };
  const h = await start({ olderBuilds: [older] });
  const old = await connect(h, { fingerprint: older, deviceId: 'old' });
  const now = await connect(h, { deviceId: 'now' });
  await make(h, now, 'both');
  expect(await waitFor(() => old.title() === 'both')).toBe(true);
  // The module only the current build has can't be used yet.
  const config = JSON.parse(readFileSync(join(h.dir, 'shapeshift.json'), 'utf8'));
  expect(config).toMatchObject({ fingerprint: STUDIO_FINGERPRINT, nativeManifest: Object.fromEntries(before) });
  expect(config.nativeManifest).not.toHaveProperty([added![0]]);
  const other = startPhone({ fingerprint: { ...older, runtime: 'studio-0.0' }, deviceId: 'other' });
  phones.push(other);
  other.client.connect(`ws://127.0.0.1:${h.port}`, h.pairing().token);
  expect(await waitFor(() => other.client.status.rejected?.reason === 'fingerprint')).toBe(true);
});

it('keeps a native module whose version changed, and all of them without older builds', () => {
  const modules = { '@scope/a': '2.0.0', b: '1.0.0', c: '1.0.0' };
  expect(nativeModulesOf([], modules)).toEqual(modules);
  expect(nativeModulesOf([{ native: '@scope/a@1.0.0,b@1.0.0' }, { native: 'b@1.0.0,@scope/a@2.0.0,c@1.0.0' }], modules)).toEqual({ '@scope/a': '2.0.0', b: '1.0.0' });
});

it('with one folder there is one project and no others', async () => {
  const h = await start({ project: join(home, 'one') });
  expect(h.projects()).toMatchObject([{ id: 'one', name: 'one', dir: join(home, 'one') }]);
  expect(h.history('one').checkpoints).toEqual([]);
  await expect(h.createProject('x')).rejects.toMatchObject({ code: 'invalid' });
});

it('a folder without git has an empty history', () => {
  expect(readHistory(home)).toMatchObject({ checkpoints: [], current: ROOT, undo: null });
});
