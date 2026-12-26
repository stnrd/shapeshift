// Versioned app data through the real runtime: hot swap with migration, code rollback with newer
// data, restore, app restart, broken migrations. Ported from the spike's test/data-suite.js.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createData, memoryBackend, type MemoryBackend } from '../src';
import { boot, plugin } from './helpers';

const v1 = plugin(`
function Home() {
  const [list, setList] = useData('workouts.list', { version: 1, initial: [] });
  return h(View, null,
    h(Text, { testID: 'title' }, 'v1: ' + list.length + ' workouts, ' + list.reduce((n, w) => n + w.reps, 0) + ' reps'),
    h(Pressable, { testID: 'add', onPress: () => setList((l) => [...l, { name: 'Pushups', reps: 20 }]) }, h(Text, null, 'Add')));
}`);

const v2 = plugin(`
function Home() {
  const [list, setList] = useData('workouts.list', {
    version: 2,
    initial: [],
    migrate: { 2: (v1) => v1.map((w) => ({ name: w.name, sets: [w.reps] })) },
  });
  return h(View, null,
    h(Text, { testID: 'title' }, 'v2: ' + list.length + ' workouts, ' + list.reduce((n, w) => n + w.sets.length, 0) + ' sets'),
    h(Pressable, { testID: 'add', onPress: () => setList((l) => [...l, { name: 'Squats', sets: [10, 10, 10] }]) }, h(Text, null, 'Add')));
}`);

// The migration assumes a field that version 1 data doesn't have, so it throws.
const v2BadMigration = plugin(`
function Home() {
  const [list] = useData('workouts.list', { version: 2, initial: [], migrate: { 2: (v1) => v1.map((w) => ({ name: w.name, sets: w.details.sets })) } });
  return h(Text, { testID: 'title' }, String(list.length));
}`);

// Raises the version to 3 but forgets migrate[3].
const v3MissingStep = plugin(`
function Home() {
  const [list] = useData('workouts.list', { version: 3, initial: [], migrate: { 2: (x) => x } });
  return h(Text, { testID: 'title' }, String(list.length));
}`);

const stored = (backend: MemoryBackend, key = 'data:workouts.list') => {
  const raw = backend.map.get(key);
  return raw ? JSON.parse(raw) : null;
};

// React logs the errors the boundaries catch; they are expected here.
beforeAll(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterAll(() => {
  vi.restoreAllMocks();
});

describe('versioned data across plugin versions', () => {
  // One story, step by step: each step starts from the state the previous one left.
  const backend = memoryBackend();
  let a: Awaited<ReturnType<typeof boot>>;

  it('v1 saves workouts as data version 1, with the writing plugin recorded', async () => {
    a = await boot(backend);
    await a.load('workouts', v1, 'v1');
    a.press('add');
    a.press('add');
    await a.rt.data.flush();
    expect(a.text()).toMatch(/v1: 2 workouts, 40 reps/);
    expect(stored(backend)).toMatchObject({ v: 1, by: 'workouts' });
    expect(stored(backend).data).toHaveLength(2);
  });

  it('hot swap to v2 migrates the data and keeps a snapshot of version 1', async () => {
    await a.load('workouts', v2, 'v2');
    await a.rt.data.flush();
    expect(a.text()).toMatch(/v2: 2 workouts, 2 sets/);
    expect(stored(backend).v).toBe(2);
    expect(stored(backend, 'snap:workouts.list:1').data).toHaveLength(2);
    expect(a.events('data-migrated')).toHaveLength(1);

    a.press('add');
    await a.rt.data.flush();
    expect(a.text()).toMatch(/v2: 3 workouts, 5 sets/);
  });

  it('rollback to v1 shows the shell notice and leaves version 2 data untouched', async () => {
    const before = backend.map.get('data:workouts.list');
    await a.load('workouts', v1, 'v1');
    expect(a.has('shapeshift-data-notice')).toBe(true);
    expect(a.events('render-error')).toHaveLength(0);
    expect(a.events('data-newer')).toHaveLength(1);
    expect(a.rt.loader.current.has('workouts')).toBe(true); // not rolled back or unloaded
    expect(backend.map.get('data:workouts.list')).toBe(before);
    expect(a.has('shapeshift-restore-data')).toBe(true); // a version 1 snapshot exists
  });

  it('restore brings back the data from before the update and keeps version 2 as a backup', async () => {
    a.press('shapeshift-restore-data');
    await a.rt.data.flush();
    expect(a.text()).toMatch(/v1: 2 workouts, 40 reps/);
    expect(stored(backend).v).toBe(1);
    expect(stored(backend, 'snap:workouts.list:2').data).toHaveLength(3);
  });

  it('forward to v2 again migrates the restored data without overwriting the backup', async () => {
    await a.load('workouts', v2, 'v2');
    await a.rt.data.flush();
    expect(a.text()).toMatch(/v2: 2 workouts, 2 sets/);
    expect(stored(backend, 'snap:workouts.list:2').data).toHaveLength(3);
    a.r.unmount();
  });

  it('app restart loads the v2 data as is, without migrating again', async () => {
    const b = await boot(backend);
    await b.load('workouts', v2, 'v2');
    expect(b.text()).toMatch(/v2: 2 workouts, 2 sets/);
    expect(b.events('data-migrated')).toHaveLength(0);
    b.r.unmount();
  });
});

describe('broken migrations', () => {
  it('a failing migration is a render error for the agent and changes nothing', async () => {
    const seeded = memoryBackend({
      'data:workouts.list': JSON.stringify({ v: 1, data: [{ name: 'Pushups', reps: 20 }], at: 0, by: 'workouts' }),
    });
    const c = await boot(seeded);
    await c.load('workouts', v2BadMigration);
    expect(c.events('render-error')[0]?.error).toMatch(/migrating data from version 1 to 2 failed/);
    expect(stored(seeded).v).toBe(1);
    expect(seeded.map.has('snap:workouts.list:1')).toBe(false);
    c.r.unmount();
  });

  it('raising the version without a migration step gives a clear error', async () => {
    const d = await boot(memoryBackend());
    await d.load('workouts', v3MissingStep);
    expect(d.events('render-error')[0]?.error).toMatch(/migrate\[3\]/);
    d.r.unmount();
  });
});

describe('one data store per app (host project)', () => {
  const rec = (data: unknown, v = 1) => JSON.stringify({ v, data, at: 1, by: null });

  it('each scope reads and writes its own records', async () => {
    const backend = memoryBackend();
    const data = createData({ backend });
    await data.ready;
    data.setScope('a');
    data.open('count', { initial: 0 }).set(5);
    data.setScope('b');
    expect(data.open('count', { initial: 0 }).get()).toBe(0);
    data.open('count', { initial: 0 }).set(7);
    data.setScope('a');
    expect(data.open('count', { initial: 0 }).get()).toBe(5);
    await data.flush();
    expect([...backend.map.keys()].sort()).toEqual(['w/a/data:count', 'w/b/data:count']);
  });

  it('records from before projects move to the first scope set, without overwriting its own', async () => {
    const backend = memoryBackend({ 'data:notes': rec(['old']), 'snap:notes:1': rec(['older']), 'data:count': rec(1), 'w/a/data:count': rec(9) });
    const data = createData({ backend });
    await data.ready;
    expect(data.scope).toBe(null);
    data.setScope('a');
    expect(data.record('notes')?.data).toEqual(['old']);
    expect(data.snapshots('notes').map((s) => s.data)).toEqual([['older']]);
    expect(data.record('count')?.data).toBe(9); // the app's own record wins
    data.setScope('b');
    expect(data.record('notes')).toBe(null); // moved to a, not copied to every app
    await data.flush();
    expect(backend.map.has('data:notes')).toBe(false);
    expect(backend.map.has('data:count')).toBe(true); // left where it was, nothing lost
  });

  it('removes the records of a deleted app, also ones just written, but never of the app in use', async () => {
    const backend = memoryBackend({ 'w/a/data:x': rec(1), 'w/a/snap:x:1': rec(1), 'w/ab/data:x': rec(2), 'data:x': rec(3) });
    const data = createData({ backend });
    await data.ready;
    data.setScope('a');
    data.open('y', { initial: 0 }).set(5);
    await expect(data.removeScope('a')).rejects.toThrow(/in use/);
    data.setScope('b');
    await data.removeScope('a');
    await data.flush();
    expect([...backend.map.keys()].sort()).toEqual(['data:x', 'w/ab/data:x']);
    data.setScope('a');
    expect(data.record('x')).toBe(null);
  });

  it('removes them also before the store is loaded, and after writes that are still going on', async () => {
    const backend = memoryBackend({ 'w/a/data:x': rec(1) });
    const slow = { ...backend, load: async () => (await new Promise((r) => setTimeout(r, 10)), backend.load()), save: async (k: string, v: string) => (await new Promise((r) => setTimeout(r, 20)), backend.save(k, v)) };
    const early = createData({ backend: slow });
    await early.removeScope('a'); // no data.ready first
    expect(backend.map.size).toBe(0);
    early.setScope('a');
    early.open('y', { initial: 0 }).set(5);
    early.setScope('b');
    await early.removeScope('a');
    await new Promise((r) => setTimeout(r, 50));
    expect(backend.map.size).toBe(0);
  });
});
