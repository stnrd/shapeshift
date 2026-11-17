// Several workspaces (apps) on one host: switching the host from one workspace to another with a
// phone connected (it stays paired, gets the other app's plugins and checkpoints, and keeps each app's
// data apart).
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHost, type Host } from '../src/host.ts';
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
