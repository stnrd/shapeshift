// The plugin set (plugin-set.ts) and the crash watch after a push (health.ts).
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, expect, it } from 'vitest';
import { watchCrashes } from '../src/health.ts';
import type { HostEvent } from '../src/host.ts';
import { LOCK_FILE, pluginSetKey, readPluginSet, samePluginSet, writePluginSet } from '../src/plugin-set.ts';

const dir = mkdtempSync(join(tmpdir(), 'shapeshift-set-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

it('reads what it wrote; no lock file is the empty set; a broken one throws', () => {
  expect(readPluginSet(dir)).toEqual({});
  writePluginSet(dir, { home: 'aaaa', todo: 'bbbb' });
  expect(readPluginSet(dir)).toEqual({ home: 'aaaa', todo: 'bbbb' });
  writeFileSync(join(dir, LOCK_FILE), '{ broken');
  expect(() => readPluginSet(dir)).toThrow();
});

it('sets are equal whatever order the names are in', () => {
  expect(samePluginSet({ a: '1', b: '2' }, { b: '2', a: '1' })).toBe(true);
  expect(samePluginSet({ a: '1' }, { a: '2' })).toBe(false);
  expect(samePluginSet({ a: '1' }, { a: '1', b: '2' })).toBe(false);
  expect(pluginSetKey({})).toBe(pluginSetKey({}));
});

// A host that only reports events.
const fakeHost = () => {
  const fns = new Set<(e: HostEvent) => void>();
  return {
    on(fn: (e: HostEvent) => void) {
      fns.add(fn);
      return () => fns.delete(fn);
    },
    report: (e: Partial<Extract<HostEvent, { t: 'event' }>>) => {
      for (const fn of fns) fn({ deviceId: 'p', at: Date.now(), t: 'event', type: 'render-error', ...e } as HostEvent);
    },
    listeners: () => fns.size,
  };
};

it('a crash of the pushed code ends the wait early; other crashes and events do not count', async () => {
  const host = fakeHost();
  const watch = watchCrashes(host);
  host.report({ hash: 'old' }); // a plugin that wasn't pushed
  host.report({ type: 'loaded', hash: 'new' } as never);
  setTimeout(() => host.report({ hash: 'new', name: 'home', error: 'boom' }), 20);
  const t0 = Date.now();
  const crashes = await watch.crashesOf(new Set(['new']), 2000);
  expect(Date.now() - t0).toBeLessThan(1000);
  expect(crashes).toMatchObject([{ hash: 'new', error: 'boom' }]);
  watch.stop();
  expect(host.listeners()).toBe(0);
});

it('no crash: waits the whole window and finds nothing; cleared crashes are forgotten', async () => {
  const host = fakeHost();
  const watch = watchCrashes(host);
  host.report({ hash: 'new' });
  watch.clear();
  const t0 = Date.now();
  expect(await watch.crashesOf(new Set(['new']), 100)).toEqual([]);
  expect(Date.now() - t0).toBeGreaterThanOrEqual(95);
  watch.stop();
});
