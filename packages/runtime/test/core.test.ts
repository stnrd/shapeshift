// The core without the loader, as an exported app uses it (docs/export.md §4.2): plugins are
// plain objects started in the Cordis root, and the core reports through its hooks.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as cordis from 'cordis';
import type { Context, Fiber } from 'cordis';
import React from 'react';
import TestRenderer, { act, type ReactTestRenderer } from 'react-test-renderer';
import { describe, expect, it } from 'vitest';
import { createCore, memoryBackend } from '../src';
import * as pluginApi from '../src/plugin-api';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const h = React.createElement;

async function bootCore() {
  const names = new Map<number | null, string>();
  const errors: { name: string | undefined; error: unknown }[] = [];
  const storage = memoryBackend();
  const core = createCore({
    React,
    ReactNative: { View: 'View', Text: 'Text', Pressable: 'Pressable' },
    cordis,
    storage,
    hooks: {
      emit: () => {},
      pluginOf: (fiber) => names.get(fiber.uid),
      hashOf: () => undefined,
      onError: (fiber, error) => errors.push({ name: names.get(fiber.uid), error }),
    },
  });
  await core.data.ready;
  const start = async (plugin: { name: string; inject?: string[]; apply(ctx: Context): void }) => {
    let fiber!: Fiber;
    await act(async () => {
      fiber = core.root.plugin(plugin as any);
      names.set(fiber.uid, plugin.name);
      await fiber;
    });
  };
  await new Promise((res) => setTimeout(res, 0)); // cordis starts the ui service asynchronously
  let r!: ReactTestRenderer;
  act(() => {
    r = TestRenderer.create(h(core.Slot, { name: 'screen:home', fallback: h('Text', null, 'blank') }));
  });
  const text = () => JSON.stringify(r.toJSON());
  return { core, start, errors, r, text };
}

describe('core', () => {
  it('runs a statically imported plugin with useData, and records which plugin wrote the data', async () => {
    const { core, start, text, r } = await bootCore();
    function Home() {
      const [n, setN] = core.useData('count', { version: 1, initial: 41 });
      return h('Pressable', { testID: 'add', onPress: () => setN((x) => x + 1) }, h('Text', null, `count ${n}`));
    }
    await start({ name: 'counter', inject: ['ui'], apply: (ctx) => void ctx.ui.screen('home', Home) });
    expect(text()).toContain('count 41');
    act(() => r.root.find((n) => n.props.testID === 'add').props.onPress());
    await core.data.flush();
    expect(text()).toContain('count 42');
    expect(core.data.record('count')).toMatchObject({ v: 1, data: 42, by: 'counter' });
  });

  it('shows the fallback for a crashing plugin and tells onError which plugin it was', async () => {
    const { start, text, errors } = await bootCore();
    function Home(): never {
      throw new Error('boom');
    }
    const err = console.error;
    console.error = () => {};
    try {
      await start({ name: 'broken', inject: ['ui'], apply: (ctx) => void ctx.ui.screen('home', Home) });
    } finally {
      console.error = err;
    }
    expect(text()).toContain('blank');
    expect(errors).toEqual([{ name: 'broken', error: expect.objectContaining({ message: 'boom' }) }]);
  });

  it('has no loader code, so an exported app has none either (B-3)', () => {
    const src = readFileSync(join(__dirname, '..', 'src', 'core.ts'), 'utf8');
    expect(src).not.toMatch(/new Function|\beval\(|WebSocket|shapeshift:\/\/|from '\.\/(loader|device|runtime)'/);
  });

  it("gives exported plugins the same API as the Studio's loader", async () => {
    const { core } = await bootCore();
    const exported = Object.keys(pluginApi).filter((k) => k !== 'bindPluginApi');
    expect(exported.sort()).toEqual(Object.keys(core.pluginApi).sort());
  });
});
