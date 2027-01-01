// Shared test setup: a runtime with a fake react-native, a rendered home slot, and plugins written
// as compiled CommonJS (what the host's compiler sends to the phone).
import * as cordis from 'cordis';
import React from 'react';
import * as jsxRuntime from 'react/jsx-runtime';
import TestRenderer, { act, type ReactTestRenderer } from 'react-test-renderer';
import { createRuntime, type DataBackend } from '../src';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const rn = { View: 'View', Text: 'Text', Pressable: 'Pressable' };

export async function boot(storage?: DataBackend, options?: { builtin?: Record<string, object> }) {
  const rt = createRuntime({
    React,
    jsxRuntime,
    ReactNative: rn,
    cordis,
    ...(storage ? { storage } : {}),
    ...(options?.builtin ? { builtin: options.builtin } : {}),
  });
  await rt.data.ready;
  await new Promise((res) => setTimeout(res, 0)); // cordis starts the ui service asynchronously
  await rt.builtinReady; // the plugins the binary carries start with the runtime
  let r!: ReactTestRenderer;
  act(() => {
    r = TestRenderer.create(React.createElement(rt.Slot, { name: 'screen:home', fallback: React.createElement('Text', { testID: 'title' }, 'blank') }));
  });

  const text = () => {
    const out: string[] = [];
    const go = (n: unknown): void => {
      if (n == null) return;
      if (typeof n === 'string') out.push(n);
      else if (Array.isArray(n)) n.forEach(go);
      else ((n as { children?: unknown[] }).children ?? []).forEach(go);
    };
    go(r.toJSON());
    return out.join('').replace(/\s+/g, ' ');
  };
  const press = (testID: string) =>
    act(() => {
      r.root.find((n) => n.props.testID === testID && typeof n.props.onPress === 'function').props.onPress();
    });
  const has = (testID: string) => r.root.findAll((n) => n.props.testID === testID).length > 0;
  const events = (type: string) => rt.loader.events.filter((e) => e.type === type);
  const load = async (name: string, code: string, hash: string = name) => {
    let result!: Awaited<ReturnType<typeof rt.loader.load>>;
    await act(async () => {
      result = await rt.loader.load(name, code, hash);
    });
    return result;
  };
  return { rt, r, text, press, has, events, load };
}

/** A plugin that registers `body` (the source of a component named Home) as the home screen. */
export const plugin = (body: string) => `
const { createElement: h } = require('react');
const { View, Text, Pressable } = require('react-native');
const { useData } = require('@shapeshift/runtime');
${body}
module.exports = { name: 'workouts', inject: ['ui'], apply(ctx) { ctx.ui.screen('home', Home) } };
`;

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function waitFor(fn: () => unknown, ms = 2000) {
  for (let i = 0; i < ms / 10; i++) {
    try {
      if (fn()) return true;
    } catch {}
    await sleep(10);
  }
  return false;
}
