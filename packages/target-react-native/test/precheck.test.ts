// Pre-checks on Node: type check + render/interaction smoke test with the real React Native JS,
// over plugins that are each broken in one specific way, plus a large plugin that must pass (no
// false alarms). Ported from the spike's test/precheck.mjs.
import { build } from 'esbuild';
import { cpSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createEngine, type Build, type BuildOptions } from '@shapeshift/engine';
import { reactNative } from '../src/index.ts';
import { NATIVE_MODULES } from '../src/native.ts';
import { makeProject, removeProjects } from './project.ts';

const engine = createEngine({ target: reactNative });
const precheckProject = (dir: string, options: Omit<BuildOptions, 'dir'> = {}) => engine.build({ dir, ...options });
const run = (name: string, fixturePath = `precheck/${name}.tsx`) => {
  const ws = makeProject();
  ws.copy(name, fixturePath);
  return precheckProject(ws.dir);
};
const has = (r: Build, kind: string, re?: RegExp) => r.problems.some((p) => p.kind === kind && (!re || re.test(p.message + ' ' + (p.code ?? ''))));
const show = (r: Build) => r.problems.map((p) => `${p.kind}${p.code ? ' ' + p.code : ''}: ${p.message.slice(0, 120)}`).join(' | ') || 'no problems';
/** The Studio's own chrome, which the host copies into a project as plugins/studio. */
const CHROME = fileURLToPath(new URL('../../studio-plugin/src/', import.meta.url));

beforeAll(() => engine.prepare(), 120_000);
afterAll(removeProjects);

describe('build', () => {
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

  // The Studio's own chrome is a plugin like any other: the host copies packages/studio-plugin/src
  // into a project as plugins/studio, so every change to it comes through this pre-check. It has to
  // come out clean — a type error here is told to the agent as its own mistake, and it spends its
  // fix rounds on a problem of ours (plugin-env.d.ts is the plugin API the phone provides).
  it("passes the Studio's own chrome, which the host ships as plugins/studio", async () => {
    const ws = makeProject();
    cpSync(CHROME, join(ws.dir, 'plugins', 'studio'), { recursive: true });
    const r = await precheckProject(ws.dir, { nativeManifest: { ...NATIVE_MODULES } });
    // Type check, compile and the test render of the `chrome` slot (with the app inside it): an
    // "empty" problem means the slot drew nothing, which is how a broken chrome starts.
    expect(r.ok, show(r)).toBe(true);
    expect(r.plugins.studio?.ok, show(r)).toBe(true);
  });

  it('returns the compiled code of every plugin, and why a folder has none', async () => {
    const ws = makeProject();
    ws.copy('home', 'plugins/workouts-v1.tsx');
    mkdirSync(join(ws.dir, 'plugins', 'empty'));
    const r = await precheckProject(ws.dir);
    expect(r.ok).toBe(false);
    expect(r.plugins.home).toMatchObject({ ok: true, hash: expect.stringMatching(/^[0-9a-f]{16}$/), code: expect.stringContaining('require("react-native")') });
    expect(r.plugins.empty).toEqual({ ok: false, problems: [{ kind: 'compile', plugin: 'empty', message: 'plugins/empty has no index.tsx' }] });
    expect(r.screens['screen:home']).toBeTruthy(); // the other plugin is still checked
  });

  it('checks a plugin whose entry is index.ts', async () => {
    const ws = makeProject();
    mkdirSync(join(ws.dir, 'plugins', 'store'), { recursive: true });
    writeFileSync(join(ws.dir, 'plugins', 'store', 'index.ts'), "export default { name: 'store', apply() {} }\n");
    const r = await precheckProject(ws.dir);
    expect(r.ok, show(r)).toBe(true);
    expect(r.plugins.store?.ok).toBe(true);
  });

  it('only compiles with check: false', async () => {
    const ws = makeProject();
    ws.copy('home', 'precheck/render-crash.tsx');
    const r = await precheckProject(ws.dir, { check: false });
    expect(r).toMatchObject({ ok: true, problems: [], screens: {}, plugins: { home: { ok: true } } });
  });

  it('has nothing to say about a project without plugins', async () => {
    expect(await precheckProject(makeProject().dir)).toMatchObject({ ok: true, plugins: {}, problems: [] });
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
    const ws = makeProject();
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
    const r = await precheckProject(ws.dir);
    expect(r.problems.filter((p) => p.kind === 'type'), show(r)).toEqual([]);
    expect(has(r, 'nav', /"settings"/), show(r)).toBe(true);
    expect(has(r, 'nav', /"detail"/)).toBe(false);
  });

  it('passes a plugin with a WebView like the skill example, rendered with the mock', async () => {
    const ws = makeProject();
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
    const r = await precheckProject(ws.dir, { nativeManifest: { ...NATIVE_MODULES } });
    expect(r.ok, show(r)).toBe(true);
    expect(r.screens['screen:home']).toMatch(/Loaded/);
  });

  it('passes a plugin with haptics like the skill examples, pressed with the mock', async () => {
    const ws = makeProject();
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
    const r = await precheckProject(ws.dir, { nativeManifest: { ...NATIVE_MODULES } });
    expect(r.ok, show(r)).toBe(true);
    expect(r.screens['screen:home']).toMatch(/3 pulses/);
  });

  it('fails a haptic pattern with a character pattern() does not know', async () => {
    const ws = makeProject();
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
    const r = await precheckProject(ws.dir, { nativeManifest: { ...NATIVE_MODULES } });
    expect(r.ok).toBe(false);
    expect(show(r)).toMatch(/invalid character "X"/);
  });

  it('passes a plugin with svg icons, animations and gestures like the skill examples', async () => {
    const ws = makeProject();
    ws.write(
      'swipe',
      `import { useState } from 'react'
import { Pressable, Text, View } from 'react-native'
import Svg, { Circle, Path, Text as SvgText } from 'react-native-svg'
import Animated, { FadeIn, LinearTransition, interpolate, useAnimatedStyle, useSharedValue, withSpring, withTiming } from 'react-native-reanimated'
import { GestureDetector, Gesture, usePanGesture, useTapGesture, useSimultaneousGestures } from 'react-native-gesture-handler'
import { scheduleOnRN } from 'react-native-worklets'
import type { Context } from 'cordis'
function CheckIcon({ size = 24, color = '#0a84ff' }: { size?: number; color?: string }) {
  return <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2}>
    <Circle cx={12} cy={12} r={10} /><Path d="M7 12l3 3 7-7" strokeLinecap="round" />
    <SvgText x={4} y={20}>ok</SvgText>
  </Svg>
}
function Home() {
  const [removed, setRemoved] = useState(0)
  const [taps, setTaps] = useState(0)
  const x = useSharedValue(0)
  const pressed = useSharedValue(false)
  const remove = () => setRemoved((n) => n + 1)
  const pan = usePanGesture({
    activeOffsetX: [-10, 10],
    onUpdate: (e) => { x.value = e.translationX },
    onDeactivate: (e) => {
      if (e.translationX > 40) { x.value = withTiming(400, {}, (done) => { if (done) scheduleOnRN(remove) }) }
      else x.value = withSpring(0)
    },
  })
  const tap = useTapGesture({ onBegin: () => { pressed.value = true }, onFinalize: () => { pressed.value = false } })
  const both = useSimultaneousGestures(pan, tap)
  const legacy = Gesture.Tap().numberOfTaps(2).runOnJS(true).onEnd(() => setTaps((n) => n + 1))
  const row = useAnimatedStyle(() => ({ transform: [{ translateX: x.value }], opacity: interpolate(x.value, [0, 200], [1, 0], 'clamp') }))
  return <View>
    <GestureDetector gesture={both}>
      <Animated.View style={row} entering={FadeIn.duration(200)} layout={LinearTransition}><CheckIcon /><Text>Swipe me</Text></Animated.View>
    </GestureDetector>
    <GestureDetector gesture={legacy}><View><Text>Double tap</Text></View></GestureDetector>
    <Pressable onPress={() => { x.value = withSpring(0) }}><Text>Reset</Text></Pressable>
    <Text>{removed} removed, {taps} double taps</Text>
  </View>
}
export default { name: 'swipe', inject: ['ui'], apply(ctx: Context) { ctx.ui.screen('home', Home) } }`,
    );
    const r = await precheckProject(ws.dir, { nativeManifest: { ...NATIVE_MODULES } });
    expect(r.ok, show(r)).toBe(true);
    expect(r.screens['screen:home (after interactions)']).toMatch(/2 removed, 1 double taps/);
  });

  it('fails a gesture callback that calls a JS function on the UI thread without scheduleOnRN', async () => {
    const ws = makeProject();
    ws.write(
      'swipe',
      `import { useState } from 'react'
import { Text, View } from 'react-native'
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler'
import type { Context } from 'cordis'
function Home() {
  const [moved, setMoved] = useState(0)
  const pan = usePanGesture({ onUpdate: (e) => { setMoved(e.translationX) } })
  return <GestureDetector gesture={pan}><View><Text>Moved {moved}</Text></View></GestureDetector>
}
export default { name: 'swipe', inject: ['ui'], apply(ctx: Context) { ctx.ui.screen('home', Home) } }`,
    );
    const r = await precheckProject(ws.dir, { nativeManifest: { ...NATIVE_MODULES } });
    expect(r.ok).toBe(false);
    expect(r.problems.map((p) => p.message).join('\n')).toMatch(/non-worklet function `setMoved` on the UI thread.*scheduleOnRN\(setMoved/);
  });

  it('passes the svg, reanimated, worklets and gesture-handler skill examples', async () => {
    const ws = makeProject();
    ws.write(
      'skills',
      `import { useEffect, useState } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import Svg, { Circle, Line, Path, Rect } from 'react-native-svg'
import Animated, { Extrapolation, FadeIn, FadeOut, LinearTransition, interpolate, interpolateColor, useAnimatedProps, useAnimatedStyle, useSharedValue, withSpring, withTiming } from 'react-native-reanimated'
import { GestureDetector, useExclusiveGestures, usePanGesture, usePinchGesture, useTapGesture } from 'react-native-gesture-handler'
import { scheduleOnRN } from 'react-native-worklets'
import { trigger } from 'react-native-haptic-feedback'
import type { Context } from 'cordis'

const ICONS = { trash: 'M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 002 2h6a2 2 0 002-2l1-12M9 7V4h6v3', check: 'M5 12.5l4.5 4.5L19 7' } as const
function Icon({ name, size = 24, color = '#1c1c1e', strokeWidth = 2 }: { name: keyof typeof ICONS; size?: number; color?: string; strokeWidth?: number }) {
  return <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round"><Path d={ICONS[name]} /></Svg>
}
function Bars({ values, width, height, color }: { values: number[]; width: number; height: number; color: string }) {
  const max = Math.max(1, ...values)
  const gap = 6
  const w = values.length ? (width - gap * (values.length - 1)) / values.length : 0
  return <Svg width={width} height={height}>{values.map((v, i) => { const h = (v / max) * height; return <Rect key={i} x={i * (w + gap)} y={height - h} width={w} height={h} rx={4} fill={color} /> })}</Svg>
}
function Sparkline({ values, width, height, color }: { values: number[]; width: number; height: number; color: string }) {
  if (values.length < 2) return <Svg width={width} height={height}><Line x1={0} y1={height / 2} x2={width} y2={height / 2} stroke={color} /></Svg>
  const min = Math.min(...values)
  const span = Math.max(...values) - min || 1
  const d = values.map((v, i) => \`\${i ? 'L' : 'M'}\${(i / (values.length - 1)) * width},\${height - ((v - min) / span) * height}\`).join(' ')
  return <Svg width={width} height={height}><Path d={d} stroke={color} strokeWidth={2} fill="none" strokeLinejoin="round" /></Svg>
}
const AnimatedCircle = Animated.createAnimatedComponent(Circle)
function Ring({ progress }: { progress: number }) {
  const r = 50, c = 2 * Math.PI * r
  const p = useSharedValue(0)
  useEffect(() => { p.value = withTiming(progress, { duration: 500 }) }, [progress])
  const props = useAnimatedProps(() => ({ strokeDashoffset: c * (1 - p.value) }))
  return <Svg width={120} height={120}><AnimatedCircle cx={60} cy={60} r={r} stroke="#0a84ff" strokeWidth={10} fill="none" strokeDasharray={\`\${c} \${c}\`} animatedProps={props} /></Svg>
}
function SwipeRow({ title, onDelete }: { title: string; onDelete: () => void }) {
  const x = useSharedValue(0)
  const pan = usePanGesture({
    activeOffsetX: [-10, 10],
    failOffsetY: [-10, 10],
    onUpdate: (e) => { x.value = Math.min(0, e.translationX) },
    onDeactivate: (e) => {
      if (e.translationX < -120 || e.velocityX < -800) x.value = withTiming(-500, { duration: 180 }, (done) => { if (done) scheduleOnRN(onDelete) })
      else x.value = withSpring(0)
    },
  })
  const row = useAnimatedStyle(() => ({ transform: [{ translateX: x.value }], backgroundColor: interpolateColor(x.value, [-200, 0], ['#ffd', '#fff']) }))
  return <Animated.View exiting={FadeOut.duration(150)} layout={LinearTransition} style={styles.wrap}>
    <View style={styles.behind}><Icon name="trash" color="#fff" /></View>
    <GestureDetector gesture={pan}><Animated.View style={[styles.row, row]}><Text>{title}</Text></Animated.View></GestureDetector>
  </Animated.View>
}
function clampX(x: number) {
  'worklet'
  return Math.max(-120, Math.min(120, x))
}
function Home() {
  const [items, setItems] = useState([{ id: 'a', title: 'Milk' }, { id: 'b', title: 'Eggs' }])
  const [side, setSide] = useState<'left' | 'right' | null>(null)
  const [liked, setLiked] = useState(false)
  const [opened, setOpened] = useState(0)
  const [progress, setProgress] = useState(0.2)
  const x = useSharedValue(0)
  const slide = usePanGesture({
    onUpdate: (e) => { x.value = clampX(e.translationX) },
    onDeactivate: () => {
      if (Math.abs(x.value) > 50) { scheduleOnRN(setSide, x.value > 0 ? 'right' : 'left'); scheduleOnRN(trigger, 'impactMedium') }
      x.value = withSpring(0)
    },
  })
  const knob = useAnimatedStyle(() => ({ transform: [{ translateX: x.value }], opacity: interpolate(x.value, [0, 120], [1, 0.5], Extrapolation.CLAMP) }))
  const scale = useSharedValue(1), saved = useSharedValue(1)
  const pinch = usePinchGesture({ onUpdate: (e) => { scale.value = Math.min(4, Math.max(1, saved.value * e.scale)) }, onDeactivate: () => { saved.value = scale.value } })
  const zoom = useAnimatedStyle(() => ({ transform: [{ scale: scale.value }] }))
  const doubleTap = useTapGesture({ numberOfTaps: 2, runOnJS: true, onActivate: () => setLiked(true) })
  const singleTap = useTapGesture({ runOnJS: true, onActivate: () => setOpened((n) => n + 1) })
  const taps = useExclusiveGestures(doubleTap, singleTap)
  const width = useSharedValue(0)
  useEffect(() => { width.value = withTiming(progress, { duration: 300 }) }, [progress])
  const bar = useAnimatedStyle(() => ({ width: \`\${width.value * 100}%\` }))
  return <View>
    {items.map((item) => <Animated.View key={item.id} entering={FadeIn.duration(200).delay(40)}><SwipeRow title={item.title} onDelete={() => setItems((l) => l.filter((i) => i.id !== item.id))} /></Animated.View>)}
    <GestureDetector gesture={slide}><Animated.View style={[styles.knob, knob]} /></GestureDetector>
    <GestureDetector gesture={pinch}><Animated.View style={[styles.knob, zoom]} /></GestureDetector>
    <GestureDetector gesture={taps}><View><Text>{liked ? 'Liked' : 'Not liked'}, opened {opened}</Text></View></GestureDetector>
    <Pressable onPress={() => setProgress(0.8)} hitSlop={10} accessibilityLabel="More"><Icon name="check" /></Pressable>
    <View style={styles.track}><Animated.View style={[styles.fill, bar]} /></View>
    <Ring progress={progress} /><Bars values={[3, 0, 5]} width={200} height={80} color="#0a84ff" /><Sparkline values={[1, 4, 2]} width={200} height={40} color="#0a84ff" /><Sparkline values={[]} width={200} height={40} color="#0a84ff" />
    <Text>{items.length} items, {side ?? 'none'}</Text>
  </View>
}
const styles = StyleSheet.create({
  wrap: { overflow: 'hidden' },
  behind: { ...StyleSheet.absoluteFill, backgroundColor: '#ff3b30', alignItems: 'flex-end', justifyContent: 'center', paddingRight: 20 },
  row: { backgroundColor: '#fff', paddingVertical: 14, paddingHorizontal: 16 },
  knob: { width: 40, height: 40, borderRadius: 20, backgroundColor: '#0a84ff' },
  track: { height: 6, backgroundColor: '#eee' },
  fill: { height: 6, backgroundColor: '#0a84ff' },
})
export default { name: 'skills', inject: ['ui'], apply(ctx: Context) { ctx.ui.screen('home', Home) } }`,
    );
    const r = await precheckProject(ws.dir, { nativeManifest: { ...NATIVE_MODULES } });
    expect(r.ok, show(r)).toBe(true);
    // a swiped row was deleted (scheduleOnRN after withTiming), the slider and the double tap ran
    expect(r.screens['screen:home (after interactions)']).toMatch(/Liked.*1 items, right/);
  });

  const home = (imports: string, body: string, before = '') => `import { useEffect, useState } from 'react'
import { Text, View } from 'react-native'
${imports}
import type { Context } from 'cordis'
${before}
function Home() {
${body}
}
export default { name: 'p', inject: ['ui'], apply(ctx: Context) { ctx.ui.screen('home', Home) } }`;
  const check = async (source: string) => {
    const ws = makeProject();
    ws.write('p', source);
    return precheckProject(ws.dir, { nativeManifest: { ...NATIVE_MODULES } });
  };

  it('has every export of the real packages in the mocks, also next to a default import', async () => {
    for (const pkg of ['react-native-svg', 'react-native-reanimated', 'react-native-worklets', 'react-native-gesture-handler']) {
      const bundle = await build({
        entryPoints: [join(__dirname, '..', '..', '..', 'node_modules', pkg, 'src', 'index.ts')],
        bundle: true, write: false, outdir: 'out', format: 'esm', metafile: true, logLevel: 'silent',
        resolveExtensions: ['.native.tsx', '.native.ts', '.tsx', '.ts', '.js', '.json'],
        loader: { '.js': 'jsx' },
        plugins: [{ name: 'external', setup: (b) => b.onResolve({ filter: /^[^./]/ }, (a) => ({ path: a.path, external: true })) }],
      });
      // The RNSVG* native components aren't for plugins.
      const names = Object.values(bundle.metafile.outputs)[0]!.exports.filter((n) => n !== 'default' && !n.startsWith('RNSVG'));
      expect(names.length).toBeGreaterThan(20);
      const all = names.map((n) => `['${n}', api.${n}]`).join(', ');
      const imports = pkg === 'react-native-reanimated' || pkg === 'react-native-svg' ? `import Default, * as api from '${pkg}'\nexport const used = Default` : `import * as api from '${pkg}'`;
      const r = await check(home(imports, `  const missing = ([${all}] as [string, unknown][]).filter(([, v]) => v === undefined).map(([n]) => n)\n  return <Text>missing: {missing.join(' ') || 'none'}.</Text>`));
      expect(r.ok, show(r)).toBe(true);
      expect(r.screens['screen:home'], pkg).toBe('missing: none .');
    }
  }, 60_000);

  it('passes CSS transitions, a shared transition boundary and a worklet that calls itself', async () => {
    const r = await check(
      home(
        `import Animated, { SharedTransitionBoundary, css, cubicBezier, useSharedValue } from 'react-native-reanimated'
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler'
import { scheduleOnRN } from 'react-native-worklets'`,
        `  const [snapped, setSnapped] = useState(-1)
  const x = useSharedValue(0)
  const pan = usePanGesture({ onUpdate: (e) => { x.value = snap(e.translationX) }, onDeactivate: () => { scheduleOnRN(setSnapped, x.value) } })
  return <SharedTransitionBoundary isActive><GestureDetector gesture={pan}><Animated.View style={styles.box}><Text>at {snapped}</Text></Animated.View></GestureDetector></SharedTransitionBoundary>`,
        `const styles = css.create({ box: { transitionProperty: 'opacity', transitionDuration: 200, transitionTimingFunction: cubicBezier(0.2, 0, 0, 1) } })
function snap(v: number): number {
  'worklet'
  return v > 100 ? snap(v - 100) : v
}`,
      ),
    );
    expect(r.ok, show(r)).toBe(true);
    expect(r.screens['screen:home (after interactions)']).toBe('at 40'); // 240 to the right
  });

  it('runs the code behind a far swipe to the left', async () => {
    const r = await check(
      home(
        "import { GestureDetector, usePanGesture } from 'react-native-gesture-handler'",
        `  const [gone, setGone] = useState(false)
  const pan = usePanGesture({ onDeactivate: (e) => { if (e.translationX < -120) setGone(true) } })
  return <GestureDetector gesture={pan}><View><Text>{gone ? 'gone' : 'here'}</Text></View></GestureDetector>`,
      ),
    );
    expect(r.problems.map((p) => p.message).join('\n')).toMatch(/non-worklet function `setGone` on the UI thread/);
  });

  it('presses the buttons below a long list of swipe rows', async () => {
    const r = await check(
      home(
        "import { Pressable } from 'react-native'\nimport { GestureDetector, usePanGesture } from 'react-native-gesture-handler'",
        `  const [pressed, setPressed] = useState(false)
  return <View>{Array.from({ length: 30 }, (_, i) => <Row key={i} />)}<Pressable onPress={() => setPressed(true)}><Text>{pressed ? 'pressed' : 'press'}</Text></Pressable></View>`,
        `function Row() {
  const pan = usePanGesture({ onUpdate: () => {} })
  return <GestureDetector gesture={pan}><View><Text>row</Text></View></GestureDetector>
}`,
      ),
    );
    expect(r.ok, show(r)).toBe(true);
    expect(r.screens['screen:home (after interactions)']).toMatch(/pressed/);
  });

  it('runs every v2 callback: onUpdate next to onChange, and onEnd with success', async () => {
    const gesture = (chain: string) =>
      check(
        home(
          "import { Gesture, GestureDetector } from 'react-native-gesture-handler'",
          `  const [n, setN] = useState(0)
  const g = ${chain}
  return <GestureDetector gesture={g}><View><Text>{n}</Text></View></GestureDetector>`,
        ),
      );
    for (const chain of ['Gesture.Tap().onEnd((_e, success) => { if (success) setN(1) })', 'Gesture.Pan().onUpdate(() => { setN(1) }).onChange(() => {})', 'Gesture.Pan().onUpdate(() => {}).onChange(() => { setN(1) })']) {
      expect((await gesture(chain)).problems.map((p) => p.message).join('\n'), chain).toMatch(/non-worklet function `setN`/);
    }
  });

  it('reports an error in an animation that an effect starts after the last swipe, on its own screen', async () => {
    const ws = makeProject();
    ws.write(
      'p',
      home(
        `import { useSharedValue, withTiming } from 'react-native-reanimated'
import { GestureDetector, useTapGesture } from 'react-native-gesture-handler'
import { scheduleOnRN } from 'react-native-worklets'`,
        `  const [on, setOn] = useState(false)
  const x = useSharedValue(0)
  const tap = useTapGesture({ onActivate: () => { scheduleOnRN(setOn, true) } })
  useEffect(() => { if (on) x.value = withTiming(1, {}, () => { throw new Error('late') }) }, [on])
  return <GestureDetector gesture={tap}><View><Text>one</Text></View></GestureDetector>`,
      ),
    );
    ws.write('q', `import { Text } from 'react-native'
import type { Context } from 'cordis'
export default { name: 'q', inject: ['ui'], apply(ctx: Context) { ctx.ui.screen('two', () => <Text>two</Text>) } }`);
    const r = await precheckProject(ws.dir, { nativeManifest: { ...NATIVE_MODULES } });
    expect(r.problems.map((p) => `${p.plugin} ${p.slot} ${p.message}`)).toEqual(['p screen:home late']);
  });
});
