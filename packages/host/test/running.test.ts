// startHost() (serve.ts), the host as a program drives it: with fake-pi as the coding agent and a
// phone connected. cli.test.ts covers the same through the terminal.
import { ROOT } from '@shapeshift/protocol';
import { NATIVE_MODULES, STUDIO_FINGERPRINT } from '@shapeshift/target-react-native/native';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { readHistory } from '../src/checkpoints.ts';
import { nativeModulesOf, startHost, type RunningEvent, type RunningHost, type StartOptions } from '../src/serve.ts';
import { fixture, memoryStore, sleep, startPhone, waitFor, type PhoneOptions } from './helpers.ts';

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
/** A stand-in for OpenCode, which starts with the project and runs until the host stops it. */
function openCode() {
  const bin = join(home, 'opencode.mjs');
  const pids = join(home, 'pids');
  const agent = {
    options: { agent: 'opencode', agentBin: bin } satisfies StartOptions,
    works: () =>
      writeFileSync(
        bin,
        `#!/usr/bin/env node
import { appendFileSync } from 'node:fs';
import { createServer } from 'node:http';
appendFileSync(${JSON.stringify(pids)}, process.pid + '\\n');
const s = createServer((_, res) => res.writeHead(200).flushHeaders()).listen(0, '127.0.0.1', () => console.log('listening on http://127.0.0.1:' + s.address().port));
`,
        { mode: 0o755 },
      ),
    /** From now on it exits at once. */
    breaks: () => writeFileSync(bin, '#!/usr/bin/env node\nprocess.exit(1)\n'),
    /** Of each one started. */
    pids: () => readFileSync(pids, 'utf8').trim().split('\n').map(Number),
    /** Of each one started, whether it still runs. */
    alive: () =>
      agent.pids().map((pid) => {
        try {
          return process.kill(pid, 0);
        } catch {
          return false;
        }
      }),
  };
  agent.works();
  return agent;
}
const errors = (phone: ReturnType<typeof startPhone>) => phone.chat.filter((e) => e.type === 'error');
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
  const agent = openCode();
  const h = await start(agent.options);
  const phone = await connect(h);
  agent.breaks();
  await expect(h.createProject('Second')).rejects.toMatchObject({ code: 'agent-failed' });
  const second = h.projects()[1]!.id;
  expect(h.status()).toMatchObject({ active: second, busy: false });
  expect(() => h.reset()).toThrow(expect.objectContaining({ code: 'agent-failed' })); // not the first project's chat
  phone.client.chat('hello?');
  await sleep(100);
  expect(phone.chat.filter((e) => e.type === 'user')).toEqual([]); // nor does that one answer the phone
  agent.works();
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
  events.length = 0;
  h.removePhone('phone-1');
  expect(types()).toEqual(['phones']);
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

it('refuses everything that would disturb a turn, without troubling the phone', async () => {
  const h = await start({ agent: 'vibe', agentBin: fixture('fake-vibe.mjs') });
  const phone = await connect(h);
  const id = h.status().active;
  phone.client.chat('ask'); // the turn waits for the answer
  expect(await waitFor(() => phone.chat.some((e) => e.type === 'question'))).toBe(true);
  expect(h.status().busy).toBe(true);
  await expect(h.createProject('Other')).rejects.toMatchObject({ code: 'busy' });
  await expect(h.deleteProject(id)).rejects.toMatchObject({ code: 'busy' });
  await expect(h.goTo(id, ROOT)).resolves.toBeUndefined(); // it is there already
  expect(() => h.reset()).toThrow(expect.objectContaining({ code: 'busy' }));
  expect(() => h.clearChat()).toThrow(expect.objectContaining({ code: 'busy' }));
  expect(h.projects().map((p) => p.id)).toEqual([id]); // also no new, empty one
  await sleep(100);
  expect(errors(phone)).toEqual([]);
  phone.client.stop();
  expect(await waitFor(() => !h.status().busy, 10_000)).toBe(true);
  h.clearChat();
  expect(await waitFor(() => phone.chat.some((e) => e.type === 'status' && e.phase === 'cleared'))).toBe(true);
});

it('tells when the history changes: a turn, going to a checkpoint and a reset; and stops telling', async () => {
  const h = await start();
  const phone = await connect(h);
  const id = h.status().active;
  const count = () => events.filter((e) => e.type === 'history' && e.project === id).length;
  await make(h, phone, 'one');
  await make(h, phone, 'two');
  expect(count()).toBe(2);
  await h.goTo(id, h.history(id).checkpoints[0]!.id);
  expect(count()).toBe(3);
  let heard = 0;
  const off = h.on(() => heard++);
  h.reset();
  expect(count()).toBe(4);
  expect(heard).toBeGreaterThan(0);
  const before = heard;
  off();
  h.clearChat();
  expect(heard).toBe(before);
});

it('tells the phone which project it switched to, and keeps the pairings outside the projects', async () => {
  const h = await start();
  const phone = await connect(h);
  const p = await h.createProject('Second');
  expect(await waitFor(() => phone.chat.some((e) => e.type === 'status' && e.phase === 'project' && e.text === 'Second'))).toBe(true);
  expect(Object.keys(JSON.parse(readFileSync(join(home, 'devices.json'), 'utf8')))).toEqual(['phone-1']);
  expect(existsSync(join(p.dir, '.shapeshift', 'devices.json'))).toBe(false);
});

it('a project that cannot be opened leaves the open one as it was, chat included', async () => {
  const h = await start();
  const phone = await connect(h);
  const first = h.status().active;
  const bad = await h.createProject('Bad');
  await h.openProject(first);
  rmSync(join(bad.dir, '.git'), { recursive: true, force: true });
  rmSync(join(bad.dir, '.gitignore'));
  mkdirSync(join(bad.dir, '.gitignore')); // its repository can't be made again
  await expect(h.openProject(bad.id)).rejects.toMatchObject({ code: 'invalid', message: expect.stringContaining('switch failed') });
  expect(h.status()).toMatchObject({ active: first, busy: false });
  await make(h, phone, 'still works');
});

it('when the only other project cannot be opened, the open one is not deleted', async () => {
  const h = await start();
  const bad = h.projects()[0]!;
  const open = await h.createProject('Open');
  rmSync(join(bad.dir, '.git'), { recursive: true, force: true });
  rmSync(join(bad.dir, '.gitignore'));
  mkdirSync(join(bad.dir, '.gitignore'));
  await expect(h.deleteProject(open.id)).rejects.toThrow(/switch failed/);
  expect(h.status().active).toBe(open.id);
  expect(existsSync(open.dir)).toBe(true);
});

it('deleting the open project goes to the one used last, and tells the list changed', async () => {
  const h = await start();
  const b = await h.createProject('B');
  const c = await h.createProject('C');
  await h.openProject(b.id);
  await h.openProject(c.id);
  events.length = 0;
  await h.deleteProject(c.id);
  expect(h.status().active).toBe(b.id);
  expect(types()).toEqual(['project', 'projects']);
});

it('a project is deleted also when the agent does not start in the next one, and that is still told', async () => {
  const agent = openCode();
  const h = await start(agent.options);
  const second = await h.createProject('Second');
  agent.breaks();
  await expect(h.deleteProject(second.id)).rejects.toMatchObject({ code: 'agent-failed' });
  expect(h.projects().map((p) => p.name)).toEqual(['My app']);
  expect(existsSync(second.dir)).toBe(false);
});

it('remembers deleted projects after a restart, and leaves projects in other folders open and alone', async () => {
  const outside = mkdtempSync(join(tmpdir(), 'shapeshift-outside-'));
  try {
    const h1 = await start();
    const store = memoryStore();
    const gone = await h1.createProject('Gone');
    const phone = await connect(h1, { store });
    expect(await waitFor(() => phone.rt.data.scope === gone.id)).toBe(true);
    phone.rt.data.open('count', { initial: 0 }).set(1);
    phone.client.close();
    await h1.deleteProject(gone.id);
    await h1.close();
    hosts.length = 0;
    const file = join(home, 'projects.json');
    const data = JSON.parse(readFileSync(file, 'utf8'));
    const never = { id: 'never', name: 'Never opened', dir: join(home, 'projects', 'never'), createdAt: 1234, openedAt: 0 };
    data.list.push({ id: 'mine', name: 'Mine', dir: join(outside, 'app'), createdAt: 1, openedAt: 1 }, never);
    writeFileSync(file, JSON.stringify(data));

    const h2 = await start();
    phone.client.connect(`ws://127.0.0.1:${h2.port}`);
    expect(await waitFor(() => phone.rt.data.scope === h2.status().active)).toBe(true);
    expect(await waitFor(() => !keepsData(phone, gone.id))).toBe(true);
    expect(h2.projects().at(-1)).toMatchObject({ id: 'never', changedAt: 1234 });
    await h2.openProject('mine');
    await expect(h2.deleteProject('mine')).rejects.toMatchObject({ code: 'invalid' });
    expect(h2.status().active).toBe('mine'); // it didn't even switch away
  } finally {
    rmSync(outside, { recursive: true, force: true });
  }
});

it('stops the agent of a project it leaves, and the last one when it closes', async () => {
  const agent = openCode();
  const h = await start(agent.options);
  await h.createProject('Second');
  expect(agent.alive()).toEqual([false, true]);
  await h.close();
  expect(await waitFor(() => agent.alive().every((a) => !a))).toBe(true);
});

it('leaves a project whose agent was killed', async () => {
  const agent = openCode();
  const h = await start(agent.options);
  process.kill(agent.pids()[0]!, 'SIGKILL');
  expect(await waitFor(() => !agent.alive()[0])).toBe(true);
  await h.createProject('Second');
  expect(agent.alive()).toEqual([false, true]);
}, 15_000);

it('closing during a switch leaves no agent behind', async () => {
  const agent = openCode();
  const h = await start(agent.options);
  const switching = expect(h.createProject('Second')).rejects.toMatchObject({ code: 'agent-failed' });
  await h.close();
  await switching;
  expect(agent.alive()).toEqual([false, false]);
});

it('gives the port back when the agent does not start', async () => {
  const taken = await start();
  const { port } = taken;
  await taken.close();
  hosts.length = 0;
  const agent = openCode();
  agent.breaks();
  await expect(start({ ...agent.options, port })).rejects.toMatchObject({ code: 'agent-failed' });
  expect((await start({ port })).port).toBe(port);
});

it('passes on the number of fix rounds and whether to check the Studio build', async () => {
  const h = await start({ maxFixes: 1, checkFingerprint: false });
  const phone = await connect(h, { fingerprint: { runtime: 'another' } });
  mkdirSync(join(h.dir, 'plugins', 'home'), { recursive: true });
  writeFileSync(join(h.dir, 'plugins', 'home', 'index.tsx'), 'this is not code');
  phone.client.chat('break it');
  const end = () => events.map((e) => (e.type === 'chat' && e.event.type === 'turn-end' ? e.event : null)).find(Boolean);
  expect(await waitFor(end, 20_000)).toBe(true);
  expect(end()).toMatchObject({ fixes: 1 });
});
