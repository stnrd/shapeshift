// Several workspaces (apps) on one host: the list in workspaces.json, the move from the single
// ~/.shapeshift/default, and switching the host from one workspace to another with a phone
// connected (it stays paired, gets the other app's plugins and checkpoints, and keeps each app's
// data apart).
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHost, type Host } from '../src/host.ts';
import { openWorkspaces, prepareWorkspace } from '../src/workspaces.ts';
import { makeWorkspace, memoryStore, removeWorkspaces, startPhone, waitFor } from './helpers.ts';

const homes: string[] = [];
const newHome = () => {
  const h = mkdtempSync(join(tmpdir(), 'shapeshift-home-'));
  homes.push(h);
  return h;
};
afterAll(() => {
  for (const h of homes) rmSync(h, { recursive: true, force: true });
  removeWorkspaces();
});

describe('the workspace list', () => {
  it('a new install starts with one empty workspace, active', () => {
    const home = newHome();
    const ws = openWorkspaces(home);
    expect(ws.list()).toHaveLength(1);
    expect(ws.active()).toMatchObject({ name: 'My app', dir: join(home, 'workspaces', ws.active().id) });
    expect(ws.devicesFile).toBe(join(home, 'devices.json'));
    expect(JSON.parse(readFileSync(join(home, 'workspaces.json'), 'utf8')).active).toBe(ws.active().id);
  });

  it('takes over the workspace from before workspaces (<home>/default) in place, and its pairings', () => {
    const home = newHome();
    mkdirSync(join(home, 'default', '.shapeshift'), { recursive: true });
    writeFileSync(join(home, 'default', '.shapeshift', 'devices.json'), '{"phone-1":{"secret":"s","pairedAt":"x"}}');
    const ws = openWorkspaces(home);
    expect(ws.list()).toEqual([expect.objectContaining({ id: 'default', name: 'default', dir: join(home, 'default') })]);
    expect(ws.active().id).toBe('default');
    expect(JSON.parse(readFileSync(join(home, 'devices.json'), 'utf8'))['phone-1'].secret).toBe('s');
    expect(existsSync(join(home, 'default', '.shapeshift', 'devices.json'))).toBe(false);
  });

  it('finds a workspace by number, id or name; new, rename and activate are kept', () => {
    const home = newHome();
    let t = 1000;
    const ws = openWorkspaces(home, { now: () => ++t });
    const snake = ws.create('Snake');
    const todo = ws.create(' Todo list ');
    expect(todo.name).toBe('Todo list');
    expect(ws.find('2')).toBe(snake);
    expect(ws.find(todo.id)).toBe(todo);
    expect(ws.find('snake')).toBe(snake);
    expect(() => ws.find('9')).toThrow(/no workspace "9"/);
    ws.create('snake');
    expect(() => ws.find('Snake')).toThrow(/2 workspaces are called/);
    ws.rename('2', 'Snake game');
    expect(() => ws.rename('2', ' ')).toThrow(/name/);
    ws.activate(todo.id);

    const again = openWorkspaces(home);
    expect(again.list().map((w) => w.name)).toEqual(['My app', 'Snake game', 'Todo list', 'snake']);
    expect(again.active()).toMatchObject({ id: todo.id, openedAt: expect.any(Number) });
    expect(again.find('2').openedAt).toBe(0); // never opened
  });

  it('prepareWorkspace makes a new workspace and moves an old one to the current Studio build', () => {
    const dir = join(newHome(), 'w');
    const p = prepareWorkspace(dir, { runtime: 'studio-0.1' }, {});
    expect(p.fingerprint).toEqual({ runtime: 'studio-0.1' });
    expect(existsSync(join(dir, 'plugins'))).toBe(true);
    const moved = prepareWorkspace(dir, { runtime: 'studio-0.2' }, { 'fake-haptics': '1.0.0' });
    expect(moved).toMatchObject({ fingerprint: { runtime: 'studio-0.2' }, nativeManifest: { 'fake-haptics': '1.0.0' } });
    expect(JSON.parse(readFileSync(join(dir, 'shapeshift.json'), 'utf8')).fingerprint.runtime).toBe('studio-0.2');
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

describe('switching the host to another workspace', () => {
  const a = makeWorkspace();
  const b = makeWorkspace();
  const store = memoryStore();
  let devicesFile: string;
  let host: Host;
  let app: ReturnType<typeof startPhone>;

  beforeAll(async () => {
    devicesFile = join(newHome(), 'devices.json');
    host = await createHost({ dir: a.dir, workspace: 'a', devicesFile });
    app = startPhone({ store });
    const p = host.pairing();
    app.client.connect(p.url, p.token);
    await waitFor(() => app.client.status.state === 'connected');
  });
  afterAll(async () => {
    app.stop();
    await host.close();
  });

  it('keeps pairings in the devices file it was given, and sends the workspace with the state', async () => {
    expect(JSON.parse(readFileSync(devicesFile, 'utf8'))['phone-1']).toBeDefined();
    expect(existsSync(join(a.dir, '.shapeshift', 'devices.json'))).toBe(false);
    a.write('home', counter('A'));
    await host.checkpoint({ turn: 1, prompt: 'a counter' });
    expect(await waitFor(() => app.title() === 'A 0')).toBe(true);
    expect(store.kv.get('workspace')).toBe('a');
    expect(app.rt.data.scope).toBe('a');
  });

  it('the phone gets the other app: its plugins, its checkpoints and its own data', async () => {
    app.rt.data.open('count', { initial: 0 }).set(5);
    expect(await waitFor(() => app.title() === 'A 5')).toBe(true);

    const histories = app.histories.length;
    const state = host.switchWorkspace({ dir: b.dir, workspace: 'b' });
    expect(state).toMatchObject({ workspace: 'b', plugins: {}, force: true });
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
    host.switchWorkspace({ dir: a.dir, workspace: 'a' });
    expect(await waitFor(() => app.title() === 'A 5')).toBe(true);
    expect(app.histories.at(-1)!.checkpoints).toHaveLength(1);
    expect(app.statuses.filter((s) => s === 'disconnected')).toEqual([]);
    expect(host.connected()).toEqual(['phone-1']);
  });

  it('a workspace that cannot be opened leaves the host where it was', () => {
    const broken = join(newHome(), 'broken'); // no shapeshift.json
    mkdirSync(broken);
    expect(() => host.switchWorkspace({ dir: broken, workspace: 'broken' })).toThrow();
    expect(host).toMatchObject({ dir: a.dir, workspace: 'a' });
    expect(host.history().checkpoints).toHaveLength(1);
  });

  it('not while an agent turn runs', () => {
    host.busy = true;
    expect(() => host.switchWorkspace({ dir: b.dir, workspace: 'b' })).toThrow(/agent turn is running/);
    host.busy = false;
    expect(host.workspace).toBe('a');
  });

  it('an app restart offline starts in the last workspace, with its plugins', async () => {
    expect(await waitFor(() => JSON.parse(store.kv.get('committed') ?? '{}').home)).toBe(true); // last-known-good
    const again = startPhone({ store });
    await again.client.boot();
    expect(again.rt.data.scope).toBe('a');
    expect(await waitFor(() => again.title()?.startsWith('A '))).toBe(true);
    again.stop();
  });
});
