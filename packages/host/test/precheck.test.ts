// Pre-checks on Node: type check + render/interaction smoke test with the real React Native JS,
// over plugins that are each broken in one specific way, plus a large plugin that must pass (no
// false alarms). Ported from the spike's test/precheck.mjs.
import { NATIVE_MODULES } from '@shapeshift/protocol';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ensureBundle, precheckWorkspace, type PrecheckResult } from '../src/precheck/index.ts';
import { makeWorkspace, removeWorkspaces } from './helpers.ts';

const run = (name: string, fixturePath = `precheck/${name}.tsx`) => {
  const ws = makeWorkspace();
  ws.copy(name, fixturePath);
  return precheckWorkspace(ws.dir);
};
const has = (r: PrecheckResult, kind: string, re?: RegExp) => r.problems.some((p) => p.kind === kind && (!re || re.test(p.message + ' ' + (p.code ?? ''))));
const show = (r: PrecheckResult) => r.problems.map((p) => `${p.kind}${p.code ? ' ' + p.code : ''}: ${p.message.slice(0, 120)}`).join(' | ') || 'no problems';

beforeAll(() => ensureBundle(), 120_000);
afterAll(removeWorkspaces);

describe('precheckWorkspace', () => {
  it('passes a large plugin using real ScrollView/FlatList/SectionList/TextInput/Switch/Modal/Animated/Alert', async () => {
    const r = await run('kitchen-sink');
    expect(r.ok, show(r)).toBe(true);
    expect(r.screens['screen:home']).toMatch(/Workouts/);
    expect(r.screens['screen:home (after interactions)']).toMatch(/Total reps/);
  });

  it.each([
    ['render-crash', 'render', /items/],
    ['raw-text', 'raw-text', /sets/], // a Fabric-only crash
    ['handler-throws', 'handler', /JSON/],
    ['missing-key', 'react', /key/],
    ['update-loop', 'render', /re-renders/],
    ['list-crash', 'render', /reps/], // in a lazily rendered FlatList row
    ['freeze', 'timeout', undefined], // the worker is stopped after the time limit
  ] as const)('finds the bug in %s (%s)', async (name, kind, re) => {
    const r = await run(name);
    expect(has(r, kind, re), show(r)).toBe(true);
  });

  it('type check: style on the wrong component, wrong prop types, typos in a field and in ctx.ui', async () => {
    const r = await run('type-errors');
    expect(has(r, 'type', /fontWeight/), show(r)).toBe(true);
    expect(has(r, 'type', /TS2322/), show(r)).toBe(true);
    expect(has(r, 'type', /'rep'/), show(r)).toBe(true);
    expect(has(r, 'type', /screnn/), show(r)).toBe(true);
  });

  it('catches a data version raised without a migration step before it is pushed', async () => {
    const r = await run('missing-migration', 'data/workouts-v3-missing-step.tsx');
    expect(has(r, 'render', /migrate\[3\]/), show(r)).toBe(true);
  });

  it('passes a plugin that uses useData with a migration', async () => {
    const r = await run('data-v2', 'data/workouts-v2.tsx');
    expect(r.ok, show(r)).toBe(true);
    expect(r.screens['screen:home']).toMatch(/v2: 0 workouts/);
  });

  it('accepts navigation between screens, and finds navigate() to a screen nobody registers', async () => {
    const ws = makeWorkspace();
    ws.write(
      'nav',
      `import { Pressable, Text, View } from 'react-native'
import { useNavigation, useParams } from '@shapeshift/runtime'
import type { Context } from 'cordis'
function Home() {
  const nav = useNavigation()
  return <View>
    <Pressable onPress={() => nav.navigate('detail', { id: 1 })}><Text>Open</Text></Pressable>
    <Pressable onPress={() => nav.navigate('settings')}><Text>Settings</Text></Pressable>
  </View>
}
function Detail() { const { id } = useParams(); return <Text>Item {String(id)}</Text> }
export default { name: 'nav', inject: ['ui'], apply(ctx: Context) {
  ctx.ui.screen('home', Home)
  ctx.ui.screen('detail', Detail, { title: 'Detail' })
} }`,
    );
    const r = await precheckWorkspace(ws.dir);
    expect(r.problems.filter((p) => p.kind === 'type'), show(r)).toEqual([]);
    expect(has(r, 'nav', /"settings"/), show(r)).toBe(true);
    expect(has(r, 'nav', /"detail"/)).toBe(false);
  });

  it('passes a plugin with a WebView like the skill example, rendered with the mock', async () => {
    const ws = makeWorkspace();
    ws.write(
      'docs',
      `import { useMemo, useRef, useState } from 'react'
import { ActivityIndicator, Pressable, Text, View } from 'react-native'
import { WebView } from 'react-native-webview'
import type { Context } from 'cordis'
const html = '<button onclick="window.ReactNativeWebView.postMessage(JSON.stringify({ type: \\'tap\\' }))">Tap</button>'
const htmlSource = { html }
function Home() {
  const ref = useRef<WebView>(null)
  const [loading, setLoading] = useState(true)
  const [failed, setFailed] = useState(false)
  const [canGoBack, setCanGoBack] = useState(false)
  const [taps, setTaps] = useState(0)
  const source = useMemo(() => ({ uri: 'https://example.com' }), [])
  return <View style={{ flex: 1 }}>
    <WebView ref={ref} source={source} style={{ flex: 1 }} originWhitelist={['https://example.com']}
      mediaCapturePermissionGrantType="deny" geolocationEnabled={false}
      onLoadStart={() => { setLoading(true); setFailed(false) }} onLoadEnd={() => setLoading(false)}
      onError={() => setFailed(true)} onHttpError={(e) => { if (e.nativeEvent.statusCode >= 400) setFailed(true) }}
      onNavigationStateChange={(s) => setCanGoBack(s.canGoBack)} />
    {loading && !failed && <ActivityIndicator />}
    <Text>{loading ? 'Loading' : 'Loaded'}</Text>
    {canGoBack && <Pressable onPress={() => ref.current?.goBack()}><Text>Back</Text></Pressable>}
    <Pressable onPress={() => ref.current?.reload()}><Text>Reload</Text></Pressable>
    <WebView source={htmlSource} style={{ height: 80 }} onMessage={(e) => {
      try { if (JSON.parse(e.nativeEvent.data)?.type === 'tap') setTaps((n) => n + 1) } catch {}
    }} />
    <Text>{taps} taps</Text>
  </View>
}
export default { name: 'docs', inject: ['ui'], apply(ctx: Context) { ctx.ui.screen('home', Home) } }`,
    );
    const r = await precheckWorkspace(ws.dir, { nativeManifest: { ...NATIVE_MODULES } });
    expect(r.ok, show(r)).toBe(true);
    expect(r.screens['screen:home']).toMatch(/Loaded/);
  });

  it('passes a plugin with haptics like the skill examples, pressed with the mock', async () => {
    const ws = makeWorkspace();
    ws.write(
      'buzz',
      `import { useState } from 'react'
import { Pressable, Text, View } from 'react-native'
import { Patterns, TouchableHaptic, impact, pattern, trigger, triggerPattern } from 'react-native-haptic-feedback'
import type { Context } from 'cordis'
const LEVEL_UP = pattern('oO.O')
function Home() {
  const [count, setCount] = useState(0)
  return <View>
    <Pressable onPress={() => trigger(count % 2 ? 'notificationSuccess' : 'notificationError')}><Text>Save</Text></Pressable>
    <TouchableHaptic hapticType="impactMedium" onPress={() => setCount((n) => n + 1)}><Text>Add one</Text></TouchableHaptic>
    <Pressable onPress={() => { impact('impactHeavy', 0.3); triggerPattern(LEVEL_UP); triggerPattern(Patterns.heartbeat) }}><Text>Level up</Text></Pressable>
    <Text>{count} taps, {LEVEL_UP.length} pulses</Text>
  </View>
}
export default { name: 'buzz', inject: ['ui'], apply(ctx: Context) { ctx.ui.screen('home', Home) } }`,
    );
    const r = await precheckWorkspace(ws.dir, { nativeManifest: { ...NATIVE_MODULES } });
    expect(r.ok, show(r)).toBe(true);
    expect(r.screens['screen:home']).toMatch(/3 pulses/);
  });

  it('fails a haptic pattern with a character pattern() does not know', async () => {
    const ws = makeWorkspace();
    ws.write(
      'buzz',
      `import { Pressable, Text } from 'react-native'
import { pattern, triggerPattern } from 'react-native-haptic-feedback'
import type { Context } from 'cordis'
const notation: string = 'oXo'
function Home() {
  return <Pressable onPress={() => triggerPattern(pattern(notation))}><Text>Buzz</Text></Pressable>
}
export default { name: 'buzz', inject: ['ui'], apply(ctx: Context) { ctx.ui.screen('home', Home) } }`,
    );
    const r = await precheckWorkspace(ws.dir, { nativeManifest: { ...NATIVE_MODULES } });
    expect(r.ok).toBe(false);
    expect(show(r)).toMatch(/invalid character "X"/);
  });
});
