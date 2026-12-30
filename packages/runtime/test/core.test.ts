// The core without the loader, as an exported app uses it: plugins are
// plain objects started in the Cordis root, and the core reports through its hooks.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as cordis from 'cordis';
import type { Context, Fiber } from 'cordis';
import React from 'react';
import TestRenderer, { act, type ReactTestRenderer } from 'react-test-renderer';
import { describe, expect, it } from 'vitest';
import { createCore, createStubLink, EMPTY_LINK_STATE, memoryBackend, type StudioLink } from '../src';
import * as pluginApi from '../src/plugin-api';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const h = React.createElement;

async function bootCore(link?: StudioLink) {
  const names = new Map<number | null, string>();
  const errors: { name: string | undefined; error: unknown }[] = [];
  const storage = memoryBackend();
  const core = createCore({
    React,
    ReactNative: { View: 'View', Text: 'Text', Pressable: 'Pressable' },
    cordis,
    storage,
    ...(link ? { link } : {}),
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

  it('has no loader code, so an exported app has none either', () => {
    const src = readFileSync(join(__dirname, '..', 'src', 'core.ts'), 'utf8');
    expect(src).not.toMatch(/new Function|\beval\(|WebSocket|shapeshift:\/\/|from '\.\/(loader|device|runtime)'/);
  });

  it('renders the app the shell provides through AppView, and a placeholder without one', async () => {
    const { core } = await bootCore();
    let alone!: ReactTestRenderer;
    act(() => {
      alone = TestRenderer.create(h(core.AppView));
    });
    // Without <AppProvider> there is nothing to mount: a view a pre-check can look at, nothing more.
    expect(alone.root.findAll((n) => n.props.testID === 'shapeshift-app-view').length).toBe(1);

    const app = () => h('Text', null, 'the app');
    let wrapped!: ReactTestRenderer;
    act(() => {
      wrapped = TestRenderer.create(h(core.AppProvider, { render: app }, h(core.AppView)));
    });
    expect(JSON.stringify(wrapped.toJSON())).toContain('the app');
  });

  it('gives plugins the device link as ctx.studio, and a stub when the shell has none', async () => {
    const chats: string[] = [];
    const fake: StudioLink = {
      ...createStubLink(),
      state: () => ({ ...EMPTY_LINK_STATE, url: 'ws://computer:8787', paired: true }),
      chat: (text) => void chats.push(text),
    };
    const { core, start } = await bootCore(fake);
    const seen: { url: string | null; paired: boolean; chat: number }[] = [];
    await start({
      name: 'chrome',
      inject: ['ui', 'studio'],
      apply: (ctx: any) => {
        ctx.studio.chat('make it blue');
        const state = ctx.studio.state();
        seen.push({ url: state.url, paired: state.paired, chat: chats.length });
      },
    });
    expect(seen).toEqual([{ url: 'ws://computer:8787', paired: true, chat: 1 }]);

    // A core with no link of its own gets the stub: a plugin can still call the whole contract.
    const plain = await bootCore();
    let stubState: unknown;
    await plain.start({
      name: 'chrome',
      inject: ['studio'],
      apply: (ctx: any) => {
        ctx.studio.chat('into the void');
        ctx.studio.setAppEmpty(false);
        stubState = ctx.studio.state();
      },
    });
    expect(stubState).toMatchObject({ appEmpty: false, ready: true });
    expect(core.root.studio).toBeTruthy();
  });

  it("gives exported plugins the same API as the Studio's loader", async () => {
    const { core } = await bootCore();
    const exported = Object.keys(pluginApi).filter((k) => k !== 'bindPluginApi');
    expect(exported.sort()).toEqual(Object.keys(core.pluginApi).sort());
  });
});
