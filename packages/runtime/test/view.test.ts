// <ShapeshiftView>: a generated component in a space the app gives it. Copies of one view are apart.
import * as cordis from 'cordis';
import React from 'react';
import * as jsxRuntime from 'react/jsx-runtime';
import TestRenderer, { act, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createRuntime, memoryBackend, type ShapeshiftViewProps, type MemoryBackend } from '../src';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const h = React.createElement;

/** A view as the engine compiles it: a counter that saves, crashes on `bad`, and adds to a cart. */
const view = (version: string) => `
const { createElement: h } = require('react');
const { useData, useShellState } = require('@shapeshift/runtime');
function View({ title, bad, actions }) {
  const [n, setN] = useData('n', { version: 1, initial: 0 });
  const [draft, setDraft] = useShellState('draft', '-');
  if (bad) throw new Error('bad props');
  return h('View', { testID: title, add: () => setN((x) => x + 1), type: setDraft, buy: () => actions['cart.add']({ sku: title }) }, h('Text', null, '${version} ' + title + ' ' + n + ' ' + draft));
}
module.exports = { name: 'order', inject: ['ui'], apply(ctx) { ctx.ui.add('view:order', View) } };
`;

async function boot(storage: MemoryBackend = memoryBackend()) {
  const rt = createRuntime({ React, jsxRuntime, ReactNative: { View: 'View', Text: 'Text', Pressable: 'Pressable' }, cordis, storage });
  await rt.data.ready;
  await new Promise((res) => setTimeout(res, 0));
  const load = (version: string) => act(async () => void (await rt.loader.load('order', view(version), version)));
  let r!: ReactTestRenderer;
  const show = (...views: ShapeshiftViewProps[]) => {
    const all = h(React.Fragment, null, views.map((c) => h(rt.ShapeshiftView, { key: c.instance, fallback: h('Text', null, 'fallback'), ...c })));
    act(() => {
      if (r) r.update(all);
      else r = TestRenderer.create(all);
    });
  };
  const texts = () => r.root.findAll((n) => (n.type as unknown) === 'Text').map((n) => ([] as unknown[]).concat(n.props.children).join(''));
  const of = (title: string) => r.root.find((n) => (n.type as unknown) === 'View' && n.props.testID === title).props;
  return { rt, load, show, texts, of, storage, tree: () => r.toJSON(), unmount: () => act(() => r.unmount()) };
}
const a = { name: 'order', instance: 'msg-1', props: { title: 'A' } };
const b = { name: 'order', instance: 'msg-2', props: { title: 'B' } };

beforeEach(() => void vi.spyOn(console, 'error').mockImplementation(() => {}));
afterEach(() => void vi.restoreAllMocks());

it('shows the fallback until the view is loaded, then gives it its props', async () => {
  const { load, show, texts } = await boot();
  show(a);
  expect(texts()).toEqual(['fallback']);
  await load('v1');
  expect(texts()).toEqual(['v1 A 0 -']);
  show({ ...a, props: { title: 'A2' } });
  expect(texts()).toEqual(['v1 A2 0 -']);
});

it('keeps the data and shell state of copies apart, and shares them under one instance id', async () => {
  const { load, show, texts, of } = await boot();
  await load('v1');
  show(a, b);
  act(() => (of('A').add(), of('A').type('hello')));
  expect(texts()).toEqual(['v1 A 1 hello', 'v1 B 0 -']);
  show(a, { ...b, instance: 'msg-1' });
  expect(texts()).toEqual(['v1 A 1 hello', 'v1 B 1 hello']);
});

it('finds the data of a copy again after a restart, and forgets it on request', async () => {
  const first = await boot();
  await first.load('v1');
  first.show(a, b);
  act(() => (first.of('A').add(), first.of('B').add()));
  await first.rt.data.flush();
  const again = await boot(first.storage);
  await again.load('v1');
  again.show(a, b);
  expect(again.texts()).toEqual(['v1 A 1 -', 'v1 B 1 -']);
  again.show(b);
  await again.rt.forgetView('order', 'msg-1');
  again.show(a, b);
  expect(again.texts()).toEqual(['v1 A 0 -', 'v1 B 1 -']);
  expect([...first.storage.map.keys()]).toEqual(['data:view/order/msg-2/n']);
});

it('forgets only that copy, also when another id starts with it', async () => {
  const { rt, load, show, of, storage } = await boot();
  await load('v1');
  show(a, { ...b, instance: 'msg-1/x' }, { name: 'order', instance: 'msg-10', props: { title: 'C' } });
  act(() => (of('A').add(), of('B').add(), of('C').add()));
  show();
  await rt.forgetView('order', 'msg-1');
  expect([...storage.map.keys()].sort()).toEqual(['data:view/order/msg-1%2Fx/n', 'data:view/order/msg-10/n']);
});

it('keeps a crash in its own copy: the others run on and nothing is rolled back', async () => {
  const { rt, load, show, texts } = await boot();
  await load('v1');
  const onError = vi.fn();
  show(a, { ...b, props: { title: 'B', bad: true }, onError });
  expect(texts()).toEqual(['v1 A 0 -', 'fallback']);
  expect(rt.loader.current.get('order')?.hash).toBe('v1');
  expect(onError).toHaveBeenCalledWith(expect.objectContaining({ message: 'bad props' }));
  expect(rt.loader.events.filter((e) => /error|roll|unload/.test(e.type))).toEqual([
    { type: 'view-error', name: 'order', hash: 'v1', view: 'order', instance: 'msg-2', error: 'bad props' },
  ]);
  show({ ...a, props: { ...a.props } }, { ...b, props: { title: 'B', bad: true }, onError });
  expect(onError).toHaveBeenCalledTimes(1); // the same props again: no new try
  show(a, b);
  expect(texts()).toEqual(['v1 A 0 -', 'v1 B 0 -']);
});

it('swaps a new version into every copy, never showing two', async () => {
  const { rt, load, show, texts, of } = await boot();
  await load('v1');
  show(a);
  act(() => of('A').add());
  const seen: number[] = [];
  (rt.root.ui as unknown as { subscribe(fn: () => void): void }).subscribe(() => seen.push(texts().length));
  await load('v2');
  expect(texts()).toEqual(['v2 A 1 -']);
  expect(Math.max(...seen)).toBe(1);
});

it('hands the actions to the view', async () => {
  const { load, show, of } = await boot();
  await load('v1');
  const add = vi.fn();
  show({ ...a, actions: { 'cart.add': add } });
  of('A').buy();
  expect(add).toHaveBeenCalledWith({ sku: 'A' });
});

it('cuts the view off at its size', async () => {
  const { load, show, tree } = await boot();
  await load('v1');
  show({ ...a, size: { width: 340, maxHeight: 420 } });
  expect(tree()).toMatchObject({ type: 'View', props: { style: { width: 340, maxHeight: 420, overflow: 'hidden' } } });
});
