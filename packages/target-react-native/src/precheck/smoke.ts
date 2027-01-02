// Pre-check 3: render every screen and slot of the project plugins with the real React Native JS
// (native boundary mocked, see native/), then press every button, type into every input and scroll
// every list. Engine-agnostic: the same bundle runs on Node (fast path on the host) and on Hermes
// (the engine of the phone).
//
// Reports what would crash or misbehave on the phone:
//   load          plugin throws while loading / in apply()
//   render        a component throws while rendering (the phone shows the error boundary)
//   raw-text      a string outside <Text> (Fabric throws "Text strings must be rendered within a <Text> component")
//   handler       an onPress / onChangeText / ... throws (uncaught JS error = red screen in dev, app crash in release)
//   react         React warnings that point at real bugs (missing keys, update loops, invalid hooks)
//   empty         a screen renders nothing
//   nav           navigate() to a screen no plugin registers
//   action        a view passes something to an action that isn't plain JSON
//
// With `views` it renders those, each with its own props, instead of the slots.
//
// This file is bundled (build.ts) and runs inside a worker, not imported by the host directly.
import type { Problem, TestInput, TestRender } from '@shapeshift/engine/problem';
import { createIdleHost, createRuntime } from '@shapeshift/runtime';
import * as cordis from 'cordis';
import React, { type ReactElement } from 'react';
import * as jsxRuntime from 'react/jsx-runtime';
import * as ReactNative from 'react-native';
import TestRenderer, { type ReactTestInstance, type ReactTestRenderer, type ReactTestRendererJSON } from 'react-test-renderer';
// @ts-expect-error plain JS mocks (see native/)
import { calls } from './native/modules.js';
// @ts-expect-error plain JS mocks (see native/)
import { fatal } from './native/globals.js';
// @ts-expect-error plain JS mocks (see native/)
import { barcodeScanner, visionCamera } from './native/camera.js';
// @ts-expect-error plain JS mocks (see native/)
import { webview } from './native/webview.js';
// @ts-expect-error plain JS mocks (see native/)
import { imagePicker } from './native/image-picker.js';
// @ts-expect-error plain JS mocks (see native/)
import { haptics } from './native/haptics.js';
// @ts-expect-error plain JS mocks (see native/)
import { reactNativeSvg } from './native/svg.js';
// @ts-expect-error plain JS mocks (see native/)
import { clearLater, flushLater, hasLater, reanimated, worklets } from './native/reanimated.js';
// @ts-expect-error plain JS mocks (see native/)
import { gestureHandler } from './native/gestures.js';
import type { NativeModuleId } from '../native.ts';

// Every native module in the Studio binary, mocked (native/). Missing one is a type error.
const NATIVE_MOCKS = {
  'react-native-vision-camera': visionCamera,
  'react-native-vision-camera-barcode-scanner': barcodeScanner,
  'react-native-webview': webview,
  'react-native-haptic-feedback': haptics,
  'react-native-svg': reactNativeSvg,
  'react-native-reanimated': reanimated,
  'react-native-worklets': worklets,
  'react-native-gesture-handler': gestureHandler,
  'react-native-image-picker': imagePicker,
} satisfies Record<NativeModuleId, unknown>;

const TEXT_HOSTS = new Set(['RCTText', 'RCTVirtualText', 'AndroidTextInput', 'RCTSinglelineTextInputView', 'RCTMultilineTextInputView']);
const REACT_WARNINGS: [RegExp, string | null][] = [
  [/unique "key" prop/, 'Each list item needs a unique "key" prop'],
  [/Maximum update depth exceeded/, 'Update loop: a component sets state on every render'],
  [/Invalid hook call|Rendered (more|fewer) hooks|change in the order of Hooks/, 'Hooks are called conditionally or outside a component'],
  [/Cannot update a component .* while rendering a different component/, 'State is set during render of another component'],
  [/is not a valid style property|Invalid prop/, null],
  [/Functions are not valid as a React child|Objects are not valid as a React child/, null],
];

function act<T>(fn: () => T): T {
  let result!: T;
  TestRenderer.act(() => {
    result = fn();
  });
  return result;
}
async function actAsync<T>(fn: () => Promise<T>): Promise<T> {
  let result!: T;
  await TestRenderer.act(async () => {
    result = await fn();
  });
  return result;
}

/**
 * Runs the animation callbacks and scheduleOnRN calls that are waiting, also those of the effects
 * of the state they set: act() runs effects after its callback, so one round isn't enough.
 */
function settle() {
  try {
    for (let round = 0; round < 20 && hasLater(); round++) act(flushLater);
  } finally {
    clearLater(); // what is left belongs to this screen, not to the next one
  }
}

type Props = Record<string, any>;

// Inputs to try per handler prop. Values are the kind of thing a user would do.
const INTERACTIONS: [string, (props: Props) => unknown[]][] = [
  ['onPress', () => [{ nativeEvent: {} }]],
  ['onLongPress', () => [{ nativeEvent: {} }]],
  ['onChangeText', () => ['42']],
  ['onValueChange', (props) => [typeof props.value === 'boolean' ? !props.value : 1]],
  ['onSubmitEditing', () => [{ nativeEvent: { text: '42' } }]],
  ['onRefresh', () => []],
  ['onEndReached', () => [{ distanceFromEnd: 0 }]],
];
// Far swipes of a pan gesture (native/gestures.js). After everything else, so a list of swipe rows
// doesn't use up the interactions before the buttons had theirs.
const SWIPES: typeof INTERACTIONS = ['onSwipeLeft', 'onSwipeUp', 'onSwipeDown', 'onSwipeRight'].map((prop) => [prop, () => []]);

const errorText = (e: unknown) => String((e as Error | null)?.message ?? e);

export async function precheck({ plugins, views, maxInteractions = 40 }: TestInput & { maxInteractions?: number }): Promise<Omit<TestRender, 'ms'> & { ms: number }> {
  const t0 = Date.now();
  const problems: Problem[] = [];
  const add = (p: Problem) => {
    if (!problems.some((q) => q.kind === p.kind && q.message === p.message && q.plugin === p.plugin)) problems.push(p);
  };

  // React logs its warnings via console.error; keep the ones that indicate bugs.
  let phase = 'render';
  const origError = console.error;
  console.error = (...args: unknown[]) => {
    const msg = args.map((a) => (a instanceof Error ? a.message : String(a))).join(' ');
    for (const [re, label] of REACT_WARNINGS) {
      if (re.test(msg)) {
        add({ kind: 'react', message: label ?? msg.split('\n')[0]!.slice(0, 300), during: phase });
        return;
      }
    }
  };
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

  // The Studio's own plugin asks for the link (ctx.host) and reads it with useHost(): here it gets
  // a host that does nothing and knows nothing, so it draws its unpaired self. An app plugin that
  // uses them runs the same way.
  const host = createIdleHost();
  const rt = createRuntime({ React, jsxRuntime, ReactNative, cordis, native: NATIVE_MOCKS, extraApi: { useHost: () => host.state } });
  rt.root.plugin({ name: 'host', apply: (ctx: cordis.Context) => void ctx.provide('host', host) });
  await new Promise<void>((r) => setTimeout(() => r(), 0)); // cordis starts services asynchronously
  const ui = rt.root.ui as unknown as { slots: Map<string, { fiber: { uid: number | null } }[]> };
  const pluginOf = (fiber: { uid: number | null } | undefined) => (fiber ? rt.loader.byFiber.get(fiber.uid) : undefined);
  try {
    for (const { name, code } of plugins) {
      const before = rt.loader.events.length;
      await actAsync(() => rt.loader.load(name, code));
      for (const e of rt.loader.events.slice(before)) {
        if (e.type === 'load-failed') add({ kind: 'load', plugin: name, message: String(e.error) });
      }
    }

    const actionCalls: NonNullable<TestRender['actionCalls']> = [];
    const record = (plugin: string, slot: string, name: string) => (input: unknown) => {
      let json: string | undefined;
      try {
        json = JSON.stringify(input);
      } catch {} // it contains itself
      if (input !== undefined && json === undefined) add({ kind: 'action', plugin, slot, message: `actions["${name}"] got something that is not plain JSON`, during: phase });
      else if (actionCalls.length < 100) actionCalls.push({ name, input: json === undefined ? undefined : JSON.parse(json) });
    };
    const toRender: { slot: string; plugin: string | undefined; element: ReactElement }[] = views
      ? views.map(({ name, props, actions }, i) => {
          const slot = `example ${i + 1}`;
          const given = Object.fromEntries(actions.map((a) => [a, record(name, slot, a)]));
          return { slot, plugin: name, element: React.createElement(rt.ShapeshiftView, { name, instance: slot, props, ...(actions.length && { actions: given }) }) };
        })
      : [...ui.slots.keys()]
          .filter((s) => (ui.slots.get(s) ?? []).length)
          .map((slot) => ({
            slot,
            plugin: ui.slots.get(slot)!.map((e) => pluginOf(e.fiber)).filter(Boolean).at(-1),
            element: React.createElement(rt.Slot, { name: slot }),
          }));
    const screens: Record<string, string> = {};
    for (const { slot, plugin, element } of toRender) {
      const evStart = rt.loader.events.length;
      const eventsSince = (type: string) => rt.loader.events.slice(evStart).filter((e) => e.type === type);
      phase = `rendering ${slot}`;
      let r: ReactTestRenderer;
      try {
        r = act(() => TestRenderer.create(element));
      } catch (e) {
        add({ kind: 'render', plugin, slot, message: errorText(e) });
        continue;
      }
      try {
        settle(); // animation callbacks and scheduleOnRN from the first render
      } catch (e) {
        add({ kind: 'handler', plugin, slot, message: errorText(e), during: 'first render (animation callback)' });
      }
      const scan = (during: string) => {
        const crashes = [...eventsSince('render-error'), ...eventsSince('view-error')];
        for (const e of crashes) add({ kind: 'render', plugin: e.name ?? plugin, slot, message: String(e.error), during });
        for (const e of eventsSince('nav-error')) add({ kind: 'nav', plugin: e.name ?? plugin, slot, message: String(e.error), during });
        const json = r.toJSON();
        if (json == null) {
          if (during === 'first render' && !crashes.length) add({ kind: 'empty', plugin, slot, message: `"${slot}" renders nothing` });
          return;
        }
        walk(json, null, (text, parent) =>
          add({
            kind: 'raw-text',
            plugin,
            slot,
            during,
            message: `Text "${String(text).slice(0, 40)}" is inside <${parent ?? 'root'}>, not <Text>. Fabric throws "Text strings must be rendered within a <Text> component".`,
          }),
        );
      };
      scan('first render');
      screens[slot] = textOf(r.toJSON());

      // Interactions: each handler once, re-querying the tree after every step (it may change).
      const done = new Set<string>();
      for (let step = 0; step < maxInteractions; step++) {
        const next = findHandler(r, done, INTERACTIONS) ?? findHandler(r, done, SWIPES);
        if (!next) break;
        const { node, prop, label } = next;
        done.add(label);
        phase = `${prop} on ${label}`;
        try {
          act(() => {
            const args = [...INTERACTIONS, ...SWIPES].find(([p]) => p === prop)![1](node.props);
            const out = node.props[prop](...args);
            if (out && typeof out.then === 'function') {
              out.catch((e: unknown) => add({ kind: 'handler', plugin, slot, message: errorText(e), during: phase }));
            }
          });
          settle();
        } catch (e) {
          add({ kind: 'handler', plugin, slot, message: errorText(e), during: phase });
        }
        scan(phase);
      }
      screens[slot + ' (after interactions)'] = textOf(r.toJSON());
      act(() => r.unmount());
      clearLater();
      // after a render error the loader unloads the plugin; don't let that block the report
      if (rt.loader.pendingRollback) await Promise.race([rt.loader.pendingRollback, new Promise<void>((res) => setTimeout(() => res(), 1000))]);
    }
    for (const f of fatal as { error: string }[]) add({ kind: 'handler', message: f.error, during: 'uncaught (ErrorUtils)' });
    return { ok: problems.length === 0, problems, screens, nativeCalls: [...new Set(calls as string[])], actionCalls, ms: Date.now() - t0 };
  } finally {
    console.error = origError;
  }
}

type Json = ReactTestRendererJSON | ReactTestRendererJSON[] | string | number | null;

function walk(node: Json, textParent: string | null, onRawText: (text: string | number, parent: string | null) => void) {
  if (node == null) return;
  if (Array.isArray(node)) {
    for (const n of node) walk(n, textParent, onRawText);
    return;
  }
  if (typeof node === 'string' || typeof node === 'number') {
    if (!textParent || !TEXT_HOSTS.has(textParent)) onRawText(node, textParent);
    return;
  }
  for (const c of node.children ?? []) walk(c as Json, node.type, onRawText);
}

function textOf(node: Json) {
  const out: string[] = [];
  const go = (n: Json): void => {
    if (n == null) return;
    if (typeof n === 'string') out.push(n);
    else if (Array.isArray(n)) n.forEach(go);
    else if (typeof n === 'object') (n.children ?? []).forEach((c) => go(c as Json));
  };
  go(node);
  return out.join(' ').replace(/\s+/g, ' ').trim();
}

/**
 * The first not-yet-tried handler on a composite component (Pressable, TextInput, Switch, FlatList, ...).
 * Handlers are often passed down (TextInput -> InternalTextInput, FlatList -> VirtualizedList): only
 * the outermost component that has the prop is used. Labels are tree positions, so a re-render (new
 * inline functions) does not make the same button count as new.
 */
function findHandler(r: ReactTestRenderer, done: Set<string>, interactions: typeof INTERACTIONS) {
  const nodes = r.root.findAll((n) => typeof n.type !== 'string', { deep: true });
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i]!;
    for (const [prop] of interactions) {
      if (typeof n.props[prop] !== 'function' || passedDown(n, prop)) continue;
      const type = n.type as { displayName?: string; name?: string };
      const label = `${type.displayName ?? type.name ?? 'component'}#${i}.${prop}`;
      if (done.has(label)) continue;
      return { node: n, prop, label };
    }
  }
  return null;
}

function passedDown(n: ReactTestInstance, prop: string) {
  for (let p = n.parent; p && typeof p.type !== 'string'; p = p.parent) {
    if (typeof p.props[prop] === 'function') return true;
  }
  return false;
}
