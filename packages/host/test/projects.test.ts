// Several projects (apps) on one host: the list in projects.json, the move from the single
// ~/.shapeshift/default, and switching the host from one project to another with a phone
// connected (it stays paired, gets the other app's plugins and checkpoints, and keeps each app's
// data apart).
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createHost, type Host } from '../src/host.ts';
import { openProjects, prepareProject } from '../src/projects.ts';
import { makeProject, memoryStore, removeProjects, startPhone, waitFor } from './helpers.ts';

/** The ids the next new projects try, before random ones. */
const nextIds = vi.hoisted((): string[] => []);
vi.mock('node:crypto', async (original) => {
  const real = await original<typeof import('node:crypto')>();
  return { ...real, randomBytes: (n: number) => (nextIds.length ? Buffer.from(nextIds.shift()!, 'hex') : real.randomBytes(n)) };
});

const homes: string[] = [];
const newHome = () => {
  const h = mkdtempSync(join(tmpdir(), 'shapeshift-home-'));
  homes.push(h);
  return h;
};
afterAll(() => {
  for (const h of homes) rmSync(h, { recursive: true, force: true });
  removeProjects();
});

describe('the project list', () => {
  it('a new install starts with one empty project, active', () => {
    const home = newHome();
    const ws = openProjects(home);
    expect(ws.list()).toHaveLength(1);
    expect(ws.active()).toMatchObject({ name: 'My app', dir: join(home, 'projects', ws.active().id) });
    expect(ws.devicesFile).toBe(join(home, 'devices.json'));
    expect(JSON.parse(readFileSync(join(home, 'projects.json'), 'utf8')).active).toBe(ws.active().id);
  });

  it('takes over the project from before projects (<home>/default) in place, and its pairings', () => {
    const home = newHome();
    mkdirSync(join(home, 'default', '.shapeshift'), { recursive: true });
    writeFileSync(join(home, 'default', '.shapeshift', 'devices.json'), '{"phone-1":{"secret":"s","pairedAt":"x"}}');
    const ws = openProjects(home);
    expect(ws.list()).toEqual([expect.objectContaining({ id: 'default', name: 'default', dir: join(home, 'default') })]);
    expect(ws.active().id).toBe('default');
    expect(JSON.parse(readFileSync(join(home, 'devices.json'), 'utf8'))['phone-1'].secret).toBe('s');
    expect(existsSync(join(home, 'default', '.shapeshift', 'devices.json'))).toBe(false);
  });

  it('moves the list and folders from when projects were called workspaces, once', () => {
    const home = newHome();
    mkdirSync(join(home, 'workspaces', 'abcd1234', 'plugins'), { recursive: true });
    const list = [
      { id: 'default', name: 'default', dir: join(home, 'default'), createdAt: 1, openedAt: 1 },
      { id: 'abcd1234', name: 'Snake', dir: join(home, 'workspaces', 'abcd1234'), createdAt: 2, openedAt: 2 },
    ];
    writeFileSync(join(home, 'workspaces.json'), JSON.stringify({ active: 'abcd1234', list }));
    const ws = openProjects(home);
    expect(ws.active()).toMatchObject({ name: 'Snake', dir: join(home, 'projects', 'abcd1234') });
    expect(ws.find('default').dir).toBe(join(home, 'default'));
    expect(existsSync(join(home, 'projects', 'abcd1234', 'plugins'))).toBe(true);
    expect(existsSync(join(home, 'workspaces'))).toBe(false);
    expect(existsSync(join(home, 'workspaces.json'))).toBe(false);
    expect(openProjects(home).list()).toHaveLength(2);
  });

  it('finds a project by number, id or name; new, rename and activate are kept', () => {
    const home = newHome();
    let t = 1000;
    const ws = openProjects(home, { now: () => ++t });
    const snake = ws.create('Snake');
    const todo = ws.create(' Todo list ');
    expect(todo.name).toBe('Todo list');
    expect(ws.find('2')).toBe(snake);
    expect(ws.find(todo.id)).toBe(todo);
    expect(ws.find('snake')).toBe(snake);
    expect(() => ws.find('9')).toThrow(/no project "9"/);
    ws.create('snake');
    expect(() => ws.find('Snake')).toThrow(/2 projects are called/);
    ws.rename('2', 'Snake game');
    expect(() => ws.rename('2', ' ')).toThrow(/name/);
    ws.activate(todo.id);

    const again = openProjects(home);
    expect(again.list().map((w) => w.name)).toEqual(['My app', 'Snake game', 'Todo list', 'snake']);
    expect(again.active()).toMatchObject({ id: todo.id, openedAt: expect.any(Number) });
    expect(again.find('2').openedAt).toBe(0); // never opened
  });

  it('prepareProject makes a new project and moves an old one to the current Studio build', () => {
    const dir = join(newHome(), 'w');
    const p = prepareProject(dir, { runtime: 'studio-0.1' }, {});
    expect(p.fingerprint).toEqual({ runtime: 'studio-0.1' });
    expect(existsSync(join(dir, 'plugins'))).toBe(true);
    const moved = prepareProject(dir, { runtime: 'studio-0.2' }, { 'fake-haptics': '1.0.0' });
    expect(moved).toMatchObject({ fingerprint: { runtime: 'studio-0.2' }, nativeManifest: { 'fake-haptics': '1.0.0' } });
    expect(JSON.parse(readFileSync(join(dir, 'shapeshift.json'), 'utf8')).fingerprint.runtime).toBe('studio-0.2');
  });

  it('gives a project the Studio itself to edit, once', () => {
    const dir = join(newHome(), 'w');
    prepareProject(dir, { runtime: 'studio-0.2' }, {});
    const studio = join(dir, 'plugins', 'studio');
    expect(existsSync(join(studio, 'index.tsx'))).toBe(true);
    expect(existsSync(join(studio, 'state', 'store.ts'))).toBe(true);

    // The user's chrome is theirs: a later open does not put the shipped one back over it.
    writeFileSync(join(studio, 'index.tsx'), '// my chrome\n');
    prepareProject(dir, { runtime: 'studio-0.2' }, {});
    expect(readFileSync(join(studio, 'index.tsx'), 'utf8')).toBe('// my chrome\n');
  });
});

// A home screen that shows the app's name and a counter kept with useData.
const counter = (name: string) => `
import { View, Text } from 'react-native'
import { useData } from '@shapeshift/runtime'
import type { Context } from 'cordis'

function Home() {
  const [n] = useData('count', { version: 1, initial: 0 })
  return <View><Text testID="title">{'${name} ' + n}</Text></View>
}

export default {
  name: 'home',
  inject: ['ui'],
  apply(ctx: Context) {
    ctx.ui.screen('home', Home)
  },
}
`;

describe('switching the host to another project', () => {
  const a = makeProject();
  const b = makeProject();
  const store = memoryStore();
  let devicesFile: string;
  let host: Host;
  let app: ReturnType<typeof startPhone>;

  beforeAll(async () => {
    devicesFile = join(newHome(), 'devices.json');
    host = await createHost({ dir: a.dir, project: 'a', devicesFile });
    app = startPhone({ store });
    const p = host.pairing();
    app.client.connect(p.url, p.token);
    await waitFor(() => app.client.status.state === 'connected');
  });
  afterAll(async () => {
    app.stop();
    await host.close();
  });

  it('keeps pairings in the devices file it was given, and sends the project with the state', async () => {
    expect(JSON.parse(readFileSync(devicesFile, 'utf8'))['phone-1']).toBeDefined();
    expect(existsSync(join(a.dir, '.shapeshift', 'devices.json'))).toBe(false);
    a.write('home', counter('A'));
    await host.checkpoint({ turn: 1, prompt: 'a counter' });
    expect(await waitFor(() => app.title() === 'A 0')).toBe(true);
    expect(store.kv.get('project')).toBe('a');
    expect(app.rt.data.scope).toBe('a');
  });

  it('the phone gets the other app: its plugins, its checkpoints and its own data', async () => {
    app.rt.data.open('count', { initial: 0 }).set(5);
    expect(await waitFor(() => app.title() === 'A 5')).toBe(true);

    const histories = app.histories.length;
    const state = host.switchProject({ dir: b.dir, project: 'b' });
    expect(state).toMatchObject({ project: 'b', plugins: {}, force: true });
    expect(host.dir).toBe(b.dir);
    expect(await waitFor(() => app.title() === 'blank')).toBe(true); // A's plugin is gone
    expect(await waitFor(() => app.histories.length > histories)).toBe(true);
    expect(app.histories.at(-1)!.checkpoints).toEqual([]);

    b.write('home', counter('B')); // same plugin name, other app
    await host.checkpoint({ turn: 1, prompt: 'b counter' });
    expect(await waitFor(() => app.title() === 'B 0')).toBe(true); // not A's 5
    expect(app.rt.data.scope).toBe('b');
  });

  it('switching back brings the first app and its data back, over the same connection', async () => {
    host.switchProject({ dir: a.dir, project: 'a' });
    expect(await waitFor(() => app.title() === 'A 5')).toBe(true);
    expect(app.histories.at(-1)!.checkpoints).toHaveLength(1);
    expect(app.statuses.filter((s) => s === 'disconnected')).toEqual([]);
    expect(host.connected()).toEqual(['phone-1']);
  });

  it('a project that cannot be opened leaves the host where it was', () => {
    const broken = join(newHome(), 'broken'); // no shapeshift.json
    mkdirSync(broken);
    expect(() => host.switchProject({ dir: broken, project: 'broken' })).toThrow();
    expect(host).toMatchObject({ dir: a.dir, project: 'a' });
    expect(host.history().checkpoints).toHaveLength(1);
  });

  it('not while an agent turn runs', () => {
    host.busy = true;
    expect(() => host.switchProject({ dir: b.dir, project: 'b' })).toThrow(/agent turn is running/);
    host.busy = false;
    expect(host.project).toBe('a');
  });

  it('an app restart offline starts in the last project, with its plugins', async () => {
    expect(await waitFor(() => JSON.parse(store.kv.get('committed') ?? '{}').home)).toBe(true); // last-known-good
    const again = startPhone({ store });
    await again.client.boot();
    expect(again.rt.data.scope).toBe('a');
    expect(await waitFor(() => again.title()?.startsWith('A '))).toBe(true);
    again.stop();
  });

  it('an app that kept its project under the old name ("workspace") starts in it too', async () => {
    const old = memoryStore();
    for (const [k, v] of store.kv) old.kv.set(k === 'project' ? 'workspace' : k, v);
    const again = startPhone({ store: old });
    await again.client.boot();
    expect(again.rt.data.scope).toBe('a');
    again.stop();
  });
});

describe('deleting a project', () => {
  it('takes it off the list, remembers it, and deletes its folder', async () => {
    const home = newHome();
    const ps = openProjects(home);
    const [a, b] = [ps.create('A'), ps.create('B')];
    mkdirSync(a.dir, { recursive: true });
    await ps.delete(a.id);
    await ps.delete(b.id); // never opened: it has no folder
    expect(existsSync(a.dir)).toBe(false);
    const again = openProjects(home);
    expect(again.list().map((p) => p.name)).toEqual(['My app']);
    expect(again.deleted()).toEqual([a.id, b.id]);
  });

  it('refuses the active one, an unknown one, and folders it did not make', async () => {
    const home = newHome();
    mkdirSync(join(home, 'default'));
    const own = join(home, 'mine');
    const nested = join(home, 'projects', 'x', 'y');
    for (const d of [own, nested]) mkdirSync(d, { recursive: true });
    const p = (id: string, dir: string) => ({ id, name: id, dir, createdAt: 1, openedAt: 1 });
    writeFileSync(join(home, 'projects.json'), JSON.stringify({ active: 'main', list: [p('main', join(home, 'projects', 'main')), p('default', join(home, 'default')), p('own', own), p('nested', nested)] }));
    const ps = openProjects(home);
    await expect(ps.delete('nope')).rejects.toMatchObject({ code: 'not-found' });
    await expect(ps.delete('main')).rejects.toMatchObject({ code: 'invalid' });
    await expect(ps.delete('own')).rejects.toMatchObject({ code: 'invalid' });
    await expect(ps.delete('nested')).rejects.toMatchObject({ code: 'invalid' });
    expect(existsSync(own) && existsSync(nested)).toBe(true);
    expect(ps.list()).toHaveLength(4);
    await ps.delete('default'); // the one from before there were projects is its own
    expect(existsSync(join(home, 'default'))).toBe(false);
  });

  it('never gives a new project the id of a deleted one: phones delete the data of that id', async () => {
    const home = newHome();
    const ps = openProjects(home);
    const gone = ps.create('Gone');
    await ps.delete(gone.id);
    nextIds.push(gone.id, 'aaaaaaaa');
    expect(ps.create('New').id).toBe('aaaaaaaa');
  });
});

describe('switching to a project that is damaged', () => {
  const damage: Record<string, (dir: string) => void> = {
    'git has no commits': (dir) => mkdirSync(join(dir, '.git')),
    'the plugin list is not JSON': (dir) => writeFileSync(join(dir, 'plugins.lock.json'), '{'),
  };
  it.each(Object.keys(damage))('%s: the host keeps serving the one it had', async (what) => {
    const good = makeProject();
    const bad = makeProject({ name: 'bad', fingerprint: {} });
    const host = await createHost({ dir: good.dir, project: 'good' });
    try {
      damage[what]!(bad.dir);
      const head = host.head();
      expect(() => host.switchProject({ dir: bad.dir, project: 'bad' })).toThrow();
      expect(host.project).toBe('good');
      expect(host.dir).toBe(good.dir);
      expect(host.config.name).toBeUndefined();
      expect(host.head()).toBe(head);
    } finally {
      await host.close();
    }
  });
});
