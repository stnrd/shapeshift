// The loader's crash reporting: a crash must name the plugin and its hash, or the host can't tell
// the agent (it matches device crashes to the change by hash).
import { describe, expect, it } from 'vitest';
import { boot, plugin } from './helpers';

const good = plugin(`function Home() { return h(Text, null, 'good') }`);
const broken = plugin(`function Home() { return h(Text, null, (0, '19.3.0')()) }`);
const quietly = async <T>(fn: () => Promise<T>) => {
  const err = console.error;
  console.error = () => {};
  try {
    return await fn();
  } finally {
    console.error = err;
  }
};

describe('loader', () => {
  // On the phone React Native flushes the new screen in a microtask, while load() still awaits the
  // plugin's start, so the error boundary reports before load() has registered the plugin. The
  // test renderer renders later; this does what the boundary does, at the phone's moment.
  it('reports a crash on the first render with the plugin name and hash, and keeps the old version', async () => {
    const { rt, text, events, load } = await boot();
    await load('workouts', good, 'h1');
    rt.loader.commit('workouts');
    const ui = (rt.root as unknown as { ui: { subscribe(fn: () => void): () => void; snapshot(s: string): { fiber: never }[] } }).ui;
    const stop = ui.subscribe(() => {
      stop();
      const newest = ui.snapshot('screen:home').at(-1)!;
      // Two components of the new version crash: one report.
      queueMicrotask(() => {
        rt.loader.reportError(newest.fiber, new TypeError("'19.3.0' is not a function"));
        rt.loader.reportError(newest.fiber, new TypeError('second'));
      });
    });
    const result = await quietly(() => load('workouts', broken, 'h2'));
    expect(events('render-error')).toEqual([{ type: 'render-error', name: 'workouts', hash: 'h2', error: "'19.3.0' is not a function" }]);
    expect(result.ok).toBe(false);
    expect(rt.loader.current.get('workouts')?.hash).toBe('h1');
    expect(text()).toBe('good');
  });

  it('reports a crash after loading with the plugin name and hash, and rolls back', async () => {
    const { rt, text, events, load } = await boot();
    await load('workouts', good, 'h1');
    rt.loader.commit('workouts');
    await quietly(() => load('workouts', broken, 'h2'));
    await quietly(async () => rt.loader.pendingRollback);
    expect(events('render-error')).toEqual([expect.objectContaining({ name: 'workouts', hash: 'h2' })]);
    expect(rt.loader.current.get('workouts')?.hash).toBe('h1');
    expect(text()).toBe('good');
  });

  it('reloads without emitting events when silent', async () => {
    const { rt, events, load } = await boot();
    await load('workouts', good, 'h1');
    const count = rt.loader.events.length;
    const result = await load('workouts', good, 'h1', { silent: true });
    expect(result.ok).toBe(true);
    expect(rt.loader.events).toHaveLength(count);
    expect(events('loaded')).toHaveLength(1);
  });

  it('keeps the previous plugin and emits nothing when a silent reload fails', async () => {
    const { rt, load } = await boot();
    await load('workouts', good, 'h1');
    const ui = (rt.root as unknown as { ui: { subscribe(fn: () => void): () => void; snapshot(s: string): { fiber: never }[] } }).ui;
    const stop = ui.subscribe(() => {
      stop();
      const newest = ui.snapshot('screen:home').at(-1)!;
      queueMicrotask(() => rt.loader.reportError(newest.fiber, new TypeError("'19.3.0' is not a function")));
    });
    const count = rt.loader.events.length;
    const result = await quietly(() => load('workouts', broken, 'h2', { silent: true }));
    expect(result.ok).toBe(false);
    expect(rt.loader.current.get('workouts')?.hash).toBe('h1');
    expect(rt.loader.events).toHaveLength(count);
  });
});
