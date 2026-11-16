// Navigation between plugin screens: the screen registry the shell builds its navigator from,
// useNavigation()/useParams() through <ScreenHost>, unknown screens, hot swaps and rollbacks.
// The shell's native stack is replaced by a tiny stack in React state with the same contract.
import * as cordis from 'cordis';
import React from 'react';
import * as jsxRuntime from 'react/jsx-runtime';
import TestRenderer, { act, type ReactTestRenderer } from 'react-test-renderer';
import { describe, expect, it } from 'vitest';
import { createRuntime, type Navigation, type Params } from '../src';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const h = React.createElement;

const home = `
const { createElement: h } = require('react');
const { View, Text, Pressable } = require('react-native');
const { useNavigation } = require('@shapeshift/runtime');
function Home() {
  const nav = useNavigation();
  return h(View, null,
    h(Text, { testID: 'title' }, 'Home'),
    h(Pressable, { testID: 'open', onPress: () => nav.navigate('detail', { id: 7 }) }, h(Text, null, 'Open')),
    h(Pressable, { testID: 'bad', onPress: () => nav.navigate('settings') }, h(Text, null, 'Settings')));
}
module.exports = { name: 'home', inject: ['ui'], apply(ctx) { ctx.ui.screen('home', Home) } };
`;

const detail = (label: string) => `
const { createElement: h } = require('react');
const { View, Text, Pressable } = require('react-native');
const { useNavigation, useParams } = require('@shapeshift/runtime');
function Detail() {
  const nav = useNavigation();
  const { id } = useParams();
  return h(View, null,
    h(Text, { testID: 'title' }, '${label} ' + (id ?? 'none')),
    h(Pressable, { testID: 'back', onPress: () => nav.goBack() }, h(Text, null, 'Back')));
}
module.exports = { name: 'detail', inject: ['ui'], apply(ctx) { ctx.ui.screen('detail', Detail, { title: 'Item' }) } };
`;

async function boot() {
  const rt = createRuntime({
    React,
    jsxRuntime,
    ReactNative: { View: 'View', Text: 'Text', Pressable: 'Pressable' },
    cordis,
  });
  await rt.data.ready;
  await new Promise((res) => setTimeout(res, 0)); // cordis starts the ui service asynchronously

  // Stand-in for the Studio's native stack: shows the top route; drops routes whose screen is gone.
  let stack: { name: string; params?: Params }[] = [{ name: 'home' }];
  function Navigator() {
    const [, rerender] = React.useReducer((n: number) => n + 1, 0);
    const screens = rt.useScreens();
    stack = stack.filter((r) => r.name === 'home' || screens.some((s) => s.name === r.name));
    const nav = React.useMemo<Navigation>(
      () => ({
        navigate(name, params) {
          stack = [...stack, { name, ...(params ? { params } : {}) }];
          rerender();
        },
        goBack() {
          stack = stack.slice(0, -1);
          rerender();
        },
        canGoBack: () => stack.length > 1,
      }),
      [],
    );
    const top = stack.at(-1)!;
    return h(rt.ScreenHost, { name: top.name, navigation: nav, params: top.params, fallback: h('Text', { testID: 'title' }, 'empty') });
  }

  let r!: ReactTestRenderer;
  act(() => {
    r = TestRenderer.create(h(Navigator));
  });
  const title = () => r.root.find((n) => n.props.testID === 'title').props.children;
  const press = (testID: string) =>
    act(() => {
      r.root.find((n) => n.props.testID === testID && typeof n.props.onPress === 'function').props.onPress();
    });
  const load = async (name: string, code: string, hash = name) => {
    await act(async () => {
      await rt.loader.load(name, code, hash);
    });
  };
  return { rt, title, press, load, stack: () => stack.map((s) => s.name) };
}

describe('navigation', () => {
  it('lists the registered screens with their options, and forgets unloaded ones', async () => {
    const { rt, load } = await boot();
    expect(rt.screens()).toEqual([]);
    await load('home', home);
    await load('detail', detail('Item'));
    expect(rt.screens()).toEqual([
      { name: 'detail', options: { title: 'Item' } },
      { name: 'home', options: {} },
    ]);
    expect(rt.screens()).toBe(rt.screens()); // stable snapshot
    await act(async () => {
      await rt.loader.unload('detail');
    });
    expect(rt.screens().map((s) => s.name)).toEqual(['home']);
  });

  it('opens a screen with params and goes back', async () => {
    const { title, press, load, stack } = await boot();
    await load('home', home);
    await load('detail', detail('Item'));
    expect(title()).toBe('Home');
    press('open');
    expect(title()).toBe('Item 7');
    expect(stack()).toEqual(['home', 'detail']);
    press('back');
    expect(title()).toBe('Home');
    expect(stack()).toEqual(['home']);
  });

  it('reports navigate() to a screen nobody registers, and stays put', async () => {
    const { rt, title, press, load, stack } = await boot();
    await load('home', home, 'h1');
    press('bad');
    expect(stack()).toEqual(['home']);
    expect(title()).toBe('Home');
    const errors = rt.loader.events.filter((e) => e.type === 'nav-error');
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatchObject({ name: 'home', hash: 'h1', screen: 'settings' });
    expect(errors[0]!.error).toMatch(/ctx\.ui\.screen\("settings"/);
  });

  it('keeps the open screen and its params across a hot swap of that screen', async () => {
    const { title, press, load, stack } = await boot();
    await load('home', home);
    await load('detail', detail('Item'), 'd1');
    press('open');
    await load('detail', detail('Changed'), 'd2');
    expect(stack()).toEqual(['home', 'detail']);
    expect(title()).toBe('Changed 7');
  });

  it('drops the route when its screen disappears (rollback with nothing to go back to)', async () => {
    const { rt, title, press, load, stack } = await boot();
    await load('home', home);
    await load('detail', detail('Item'));
    press('open');
    await act(async () => {
      await rt.loader.unload('detail');
    });
    expect(stack()).toEqual(['home']);
    expect(title()).toBe('Home');
  });

  it('works without a navigator: params are empty, navigate is validated but does nothing', async () => {
    const rt = createRuntime({ React, ReactNative: { View: 'View', Text: 'Text', Pressable: 'Pressable' }, cordis });
    await rt.data.ready;
    await new Promise((res) => setTimeout(res, 0));
    await act(async () => {
      await rt.loader.load('detail', detail('Item'));
    });
    let r!: ReactTestRenderer;
    act(() => {
      r = TestRenderer.create(h(rt.Slot, { name: 'screen:detail' }));
    });
    expect(r.root.find((n) => n.props.testID === 'title').props.children).toBe('Item none');
    act(() => r.root.find((n) => n.props.testID === 'back' && n.props.onPress).props.onPress());
    expect(rt.loader.events.filter((e) => e.type === 'nav-error')).toHaveLength(0);
  });

  it('gives a screen the insets the shell passes, and zero without them', async () => {
    const rt = createRuntime({ React, jsxRuntime, ReactNative: { View: 'View', Text: 'Text' }, cordis });
    await rt.data.ready;
    await new Promise((res) => setTimeout(res, 0));
    await act(async () => {
      await rt.loader.load('home', `
const { createElement: h } = require('react');
const { Text } = require('react-native');
const { useSafeAreaInsets } = require('@shapeshift/runtime');
function Home() {
  const i = useSafeAreaInsets();
  return h(Text, { testID: 'insets' }, [i.top, i.right, i.bottom, i.left].join(','));
}
module.exports = { name: 'home', inject: ['ui'], apply(ctx) { ctx.ui.screen('home', Home) } };
`);
    });
    const insets = (props: { insets?: { top: number; right: number; bottom: number; left: number } }) => {
      let r!: ReactTestRenderer;
      act(() => {
        r = TestRenderer.create(h(rt.ScreenHost, { name: 'home', navigation: { navigate() {}, goBack() {}, canGoBack: () => false }, ...props }));
      });
      return r.root.find((n) => n.props.testID === 'insets').props.children;
    };
    expect(insets({ insets: { top: 59, right: 0, bottom: 34, left: 0 } })).toBe('59,0,34,0');
    expect(insets({})).toBe('0,0,0,0');
  });
});
