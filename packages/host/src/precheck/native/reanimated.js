// react-native-reanimated and react-native-worklets, mocked for the smoke test. The real packages
// run worklets on a second JS runtime (the UI thread) through JSI. Here: shared values are plain
// objects, animations jump to their end value (their callbacks run right after), layout animations
// do nothing, and Animated.* are the plain React Native components.
//
// Worklets run like on the phone: from the code string the compiler's Worklets plugin made, with
// the captured variables (`__closure`) checked, so calling a normal JS function from a worklet
// (a setState, a prop callback) fails here too, with the fix in the message. A function that isn't
// a worklet is called directly.
// Every export of the real packages must be a key of the mocks (precheck.test.ts checks it): next to a
// default import, esbuild copies the keys a module has, so the fallback below isn't asked.
import React from 'react'
import * as RN from 'react-native'
import { calls } from './modules.js'

const call = (name) => calls.push('reanimated.' + name)
// Later, after the current render or handler, like the hop between the UI thread and JS. The smoke
// test runs what is pending (flushLater) after every render and interaction.
const pending = []
const later = (fn, args = []) => pending.push([fn, args])
export function flushLater() {
  for (let round = 0; round < 20 && pending.length; round++) {
    for (const [fn, args] of pending.splice(0)) fn(...args)
  }
  pending.length = 0 // an animation that keeps restarting itself: stop after 20 rounds
}
/** Something is waiting: after flushLater, what the effects of the state it set started. */
export const hasLater = () => pending.length > 0
/** Forget what is waiting, so it doesn't run in the next screen. */
export const clearLater = () => void (pending.length = 0)

// ---------------- worklets on the "UI thread" ----------------

/** Marks a mock function as a worklet: it may be called from other worklets. */
const worklet = (fn) => {
  fn.__workletHash = 1
  fn.__mockWorklet = true
  return fn
}
const isWorklet = (fn) => typeof fn === 'function' && fn.__workletHash !== undefined
const ORIGINAL = Symbol('original')
const onUI = new WeakMap()
let uiDepth = 0

const isSharedValue = (v) => v != null && typeof v === 'object' && v._isReanimatedSharedValue === true
const isPlain = (v) => v != null && typeof v === 'object' && (Array.isArray(v) || Object.getPrototypeOf(v) === Object.prototype)

// A captured value as the UI runtime sees it: worklets stay callable, other functions throw.
function capture(value, name, depth = 0) {
  if (typeof value === 'function') return toUI(value, name)
  if (depth < 3 && isPlain(value) && !isSharedValue(value)) {
    if (Array.isArray(value)) return value.map((v, i) => capture(v, `${name}[${i}]`, depth + 1))
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, capture(v, `${name}.${k}`, depth + 1)]))
  }
  return value
}

// The names of the captured variables, from the worklet's code: `const[x,setCount]=this.__closure`.
const closureNames = (code) => code.match(/const\s*\[([^\]]*)\]\s*=\s*this\.__closure/)?.[1].split(',').map((n) => n.trim()) ?? []

function toUI(fn, captured) {
  if (fn.__mockWorklet || fn[ORIGINAL]) return fn // a mock, or already the UI form (nested worklets)
  if (onUI.has(fn)) return onUI.get(fn)
  let ui
  if (isWorklet(fn) && fn.__initData?.code) {
    const compiled = new Function('return ' + fn.__initData.code)()
    const names = closureNames(fn.__initData.code)
    const closure = (fn.__closure ?? []).map((v, i) => capture(v, names[i]))
    const self = { __closure: closure }
    ui = function (...args) {
      uiDepth++
      try {
        return compiled.apply(self, args)
      } finally {
        uiDepth--
      }
    }
    self._recur = ui // a worklet that calls itself: the plugin compiles that to this._recur
  } else if (isWorklet(fn)) {
    ui = fn
  } else {
    const name = captured || fn.name || 'anonymous'
    ui = () => {
      throw new Error(
        `[Worklets] Tried to synchronously call a non-worklet function \`${name}\` on the UI thread. ` +
          `Gesture callbacks and useAnimatedStyle / useDerivedValue / withTiming callbacks run on the UI thread: ` +
          `call JS functions (setState, props, navigation) with scheduleOnRN(${name}, ...args) from 'react-native-worklets', ` +
          `or add 'worklet' as the first line of \`${name}\` if it only does math or sets shared values.`,
      )
    }
  }
  ui[ORIGINAL] = fn
  onUI.set(fn, ui)
  return ui
}

/** Runs `fn` as the UI thread would: a worklet from its code string, anything else directly. */
export function runWorklet(fn, ...args) {
  if (typeof fn !== 'function') return undefined
  return isWorklet(fn) ? toUI(fn)(...args) : fn(...args)
}
const original = (fn) => fn?.[ORIGINAL] ?? fn

/** Adds the names `api` doesn't have yet, each with its fallback. */
function withNames(names, fallback, api) {
  for (const name of names) if (!(name in api)) api[name] = fallback(name)
  return api
}
const WORKLETS_RARE = [
  'WorkletsModule', 'getDynamicFeatureFlag', 'getStaticFeatureFlag', 'getUIRuntimeHolder', 'getUISchedulerHolder', 'isSerializableRef',
  'isShareableRef', 'makeShareableCloneOnUIRecursive', 'registerCustomSerializable', 'runOnRuntimeAsyncWithId', 'runOnRuntimeSyncWithId',
  'scheduleOnRuntimeWithId', 'serializableMappingCache', 'setDynamicFeatureFlag', 'shareableMappingCache', 'toggleSlowAnimationsOnUIRuntime',
]
const workletsFallback = () => worklet(() => undefined)

const scheduleOnRN = worklet((fn, ...args) => (call('scheduleOnRN'), later(original(fn), args)))
const runOnJS = worklet((fn) => worklet((...args) => scheduleOnRN(fn, ...args)))
const scheduleOnUI = worklet((fn, ...args) => (call('scheduleOnUI'), later(() => runWorklet(fn, ...args))))
const runOnUI = (fn) => (...args) => scheduleOnUI(fn, ...args)
const runOnUISync = (fn, ...args) => runWorklet(fn, ...args)

export const worklets = new Proxy(
  withNames(WORKLETS_RARE, workletsFallback, {
    __esModule: true,
    scheduleOnRN,
    runOnJS,
    scheduleOnUI,
    runOnUI,
    runOnUISync,
    runOnUIAsync: (fn, ...args) => Promise.resolve().then(() => runWorklet(fn, ...args)),
    executeOnUIRuntimeSync: (fn) => (...args) => runWorklet(fn, ...args),
    runOnRuntime: (_rt, fn) => (...args) => scheduleOnUI(fn, ...args),
    scheduleOnRuntime: (_rt, fn, ...args) => scheduleOnUI(fn, ...args),
    runOnRuntimeSync: (_rt, fn, ...args) => runWorklet(fn, ...args),
    runOnRuntimeAsync: (_rt, fn, ...args) => Promise.resolve().then(() => runWorklet(fn, ...args)),
    createWorkletRuntime: () => ({ name: 'precheck' }),
    isWorkletFunction: isWorklet,
    isUIRuntime: () => uiDepth > 0,
    isRNRuntime: () => uiDepth === 0,
    isWorkerRuntime: () => false,
    getRuntimeKind: () => (uiDepth > 0 ? 2 : 1),
    RuntimeKind: { ReactNative: 1, UI: 2, Worker: 3 },
    makeShareable: (v) => v,
    createShareable: (v) => v,
    createSerializable: (v) => v,
    makeShareableCloneRecursive: (v) => v,
    createSynchronizable: (v) => ({ getBlocking: () => v, getDirty: () => v, setBlocking: (x) => { v = typeof x === 'function' ? x(v) : x } }),
    isShareable: () => false,
    isSynchronizable: () => false,
    callMicrotasks: () => {},
    getCurrentThreadId: () => (uiDepth > 0 ? 2 : 1),
    isWorkletRuntime: () => uiDepth > 0,
    isBundleModeEnabled: () => false,
    UIRuntimeId: 1,
  }),
  {
    get(t, key) {
      if (key in t || typeof key === 'symbol' || key === 'then' || key === 'default') return t[key]
      t[key] = workletsFallback(key)
      return t[key]
    },
  },
)

// ---------------- shared values and animations ----------------

function makeMutable(initial) {
  const listeners = new Map()
  let current = initial
  const sv = {
    _isReanimatedSharedValue: true,
    get value() { return current },
    set value(v) {
      current = v
      for (const l of listeners.values()) l(v)
    },
    get: worklet(() => current),
    set: worklet((v) => { sv.value = typeof v === 'function' ? runWorklet(v, current) : v }),
    modify: worklet((fn) => { if (fn) sv.value = runWorklet(fn, current) }),
    addListener: (id, fn) => listeners.set(id, fn),
    removeListener: (id) => listeners.delete(id),
  }
  return sv
}

// An animation is its end value here; the callback (a worklet) runs right after, finished = true.
const finish = (callback) => {
  if (callback) later(() => runWorklet(callback, true, undefined))
}
const withTiming = worklet((to, _config, callback) => (finish(callback), to))
const withSpring = worklet((to, _config, callback) => (finish(callback), to))
const withDecay = worklet((_config, callback) => (finish(callback), 0))
const withDelay = worklet((_ms, animation) => animation)
const withSequence = worklet((...animations) => animations.at(-1))
const withRepeat = worklet((animation, _n, _reverse, callback) => (finish(callback), animation))
const withClamp = worklet((_config, animation) => animation)
const cancelAnimation = worklet(() => {})

// ---------------- math ----------------

const Extrapolation = { IDENTITY: 'identity', CLAMP: 'clamp', EXTEND: 'extend' }
const interpolate = worklet((x, input, output, type) => {
  if (!Array.isArray(input) || !Array.isArray(output) || input.length < 2 || input.length !== output.length) {
    throw new Error('[Reanimated] interpolate(): inputRange and outputRange must be arrays of the same length (at least 2).')
  }
  const clampLeft = type === 'clamp' || type?.extrapolateLeft === 'clamp'
  const clampRight = type === 'clamp' || type?.extrapolateRight === 'clamp'
  let i = 0
  while (i < input.length - 2 && x > input[i + 1]) i++
  const [a, b] = [input[i], input[i + 1]]
  let t = b === a ? 0 : (x - a) / (b - a)
  if (x < input[0] && clampLeft) t = 0
  if (x > input.at(-1) && clampRight) t = 1
  return output[i] + t * (output[i + 1] - output[i])
})
const interpolateColor = worklet((x, input, output) => {
  if (!Array.isArray(input) || !Array.isArray(output) || input.length !== output.length) {
    throw new Error('[Reanimated] interpolateColor(): inputRange and outputRange must be arrays of the same length.')
  }
  let i = 0
  while (i < input.length - 1 && x > input[i]) i++
  return output[i]
})
const clamp = worklet((v, min, max) => Math.min(Math.max(v, min), max))

const easing = () => worklet((t) => t)
const easingFactory = () => worklet(() => worklet((t) => t))
const Easing = {
  linear: easing(), ease: easing(), quad: easing(), cubic: easing(), sin: easing(), circle: easing(),
  exp: easing(), bounce: easing(), poly: easingFactory(), elastic: easingFactory(), back: easingFactory(),
  bezier: worklet(() => ({ factory: () => worklet((t) => t) })), bezierFn: easingFactory(), steps: easingFactory(),
  in: worklet((f) => f), out: worklet((f) => f), inOut: worklet((f) => f),
}

// ---------------- hooks ----------------

const useSharedValue = (initial) => React.useState(() => makeMutable(initial))[0]
function useDerivedValue(updater) {
  const sv = useSharedValue(undefined)
  sv.value = runWorklet(updater)
  return sv
}
const useAnimatedStyle = (updater) => runWorklet(updater) ?? {}
const useAnimatedProps = (updater) => runWorklet(updater) ?? {}
function useAnimatedReaction(prepare, react) {
  const previous = React.useRef(null)
  React.useEffect(() => {
    const next = runWorklet(prepare)
    runWorklet(react, next, previous.current)
    previous.current = next
  })
}
const useAnimatedRef = () => React.useRef(null)
function useAnimatedScrollHandler(handlers) {
  const h = typeof handlers === 'function' ? { onScroll: handlers } : handlers ?? {}
  return (e) => {
    const event = e?.nativeEvent ?? e
    for (const key of ['onBeginDrag', 'onScroll', 'onEndDrag', 'onMomentumBegin', 'onMomentumEnd']) if (h[key]) runWorklet(h[key], event, {})
  }
}
const useScrollOffset = () => useSharedValue(0)
const useEvent = (handler) => (e) => runWorklet(handler, e?.nativeEvent ?? e)
const useFrameCallback = () => ({ setActive: () => {}, isActive: false, callbackId: 1 })
const useAnimatedKeyboard = () => ({ height: useSharedValue(0), state: useSharedValue(0) })
const useAnimatedSensor = () => ({ sensor: useSharedValue({ x: 0, y: 0, z: 0, qw: 1, qx: 0, qy: 0, qz: 0, yaw: 0, pitch: 0, roll: 0, interfaceOrientation: 0 }), unregister: () => {}, isAvailable: true, config: {} })

// ---------------- components and layout animations ----------------

const ANIMATION_PROPS = ['entering', 'exiting', 'layout', 'animatedProps', 'sharedTransitionTag', 'sharedTransitionStyle', 'itemLayoutAnimation', 'skipEnteringExitingAnimations']
function createAnimatedComponent(Component) {
  const C = React.forwardRef((props, ref) => {
    const rest = { ...props, ...(props.animatedProps ?? {}), ref }
    for (const k of ANIMATION_PROPS) delete rest[k]
    return React.createElement(Component, rest)
  })
  C.displayName = 'Animated(' + (Component.displayName ?? Component.name ?? 'Component') + ')'
  return C
}
const Animated = {
  View: createAnimatedComponent(RN.View),
  Text: createAnimatedComponent(RN.Text),
  Image: createAnimatedComponent(RN.Image),
  ScrollView: createAnimatedComponent(RN.ScrollView),
  FlatList: createAnimatedComponent(RN.FlatList),
  createAnimatedComponent,
}

// FadeIn, FadeIn.duration(300).delay(50), new Keyframe({...}).duration(500), LinearTransition.springify() ...
function builder(name) {
  const target = function () {}
  const proxy = new Proxy(target, {
    get: (t, key) => (key === 'name' ? name : typeof key === 'symbol' || key === 'then' ? undefined : () => proxy),
    construct: () => proxy,
    apply: () => proxy,
  })
  return proxy
}
const LAYOUT = [
  'FadeIn', 'FadeInUp', 'FadeInDown', 'FadeInLeft', 'FadeInRight', 'FadeOut', 'FadeOutUp', 'FadeOutDown', 'FadeOutLeft', 'FadeOutRight',
  'SlideInUp', 'SlideInDown', 'SlideInLeft', 'SlideInRight', 'SlideOutUp', 'SlideOutDown', 'SlideOutLeft', 'SlideOutRight',
  'ZoomIn', 'ZoomInUp', 'ZoomInDown', 'ZoomInLeft', 'ZoomInRight', 'ZoomInRotate', 'ZoomInEasyUp', 'ZoomInEasyDown',
  'ZoomOut', 'ZoomOutUp', 'ZoomOutDown', 'ZoomOutLeft', 'ZoomOutRight', 'ZoomOutRotate', 'ZoomOutEasyUp', 'ZoomOutEasyDown',
  'BounceIn', 'BounceInUp', 'BounceInDown', 'BounceInLeft', 'BounceInRight', 'BounceOut', 'BounceOutUp', 'BounceOutDown', 'BounceOutLeft', 'BounceOutRight',
  'FlipInXUp', 'FlipInXDown', 'FlipInYLeft', 'FlipInYRight', 'FlipInEasyX', 'FlipInEasyY', 'FlipOutXUp', 'FlipOutXDown', 'FlipOutYLeft', 'FlipOutYRight', 'FlipOutEasyX', 'FlipOutEasyY',
  'StretchInX', 'StretchInY', 'StretchOutX', 'StretchOutY', 'LightSpeedInLeft', 'LightSpeedInRight', 'LightSpeedOutLeft', 'LightSpeedOutRight',
  'PinwheelIn', 'PinwheelOut', 'RollInLeft', 'RollInRight', 'RollOutLeft', 'RollOutRight',
  'RotateInDownLeft', 'RotateInDownRight', 'RotateInUpLeft', 'RotateInUpRight', 'RotateOutDownLeft', 'RotateOutDownRight', 'RotateOutUpLeft', 'RotateOutUpRight',
  'Layout', 'LinearTransition', 'FadingTransition', 'SequencedTransition', 'JumpingTransition', 'CurvedTransition', 'EntryExitTransition',
  'Keyframe', 'SharedTransition', 'BaseAnimationBuilder', 'ComplexAnimationBuilder',
]

const RARE = [
  'NativeEventsManager', 'ReanimatedLogLevel', 'ScreenTransition', 'advanceAnimationByFrame', 'advanceAnimationByTime', 'configureReanimatedLogger',
  'contrastColor', 'createAnimatedPropAdapter', 'enableLayoutAnimations', 'finishScreenTransition', 'getAnimatedStyle', 'getDynamicFeatureFlag',
  'getStaticFeatureFlag', 'getUseOfValueInStyleWarning', 'getViewProp', 'isConfigured', 'isReanimated3', 'makeShareableCloneRecursive',
  'reanimatedVersion', 'runOnRuntime', 'setDynamicFeatureFlag', 'setGestureState', 'setUpTests', 'startMapper', 'startScreenTransition',
  'stopMapper', 'withReanimatedTimer',
]
const reanimatedFallback = (key) =>
  /^use[A-Z]/.test(key) ? () => (call(key), {}) : /^[A-Z]/.test(key) ? builder(key) : worklet(() => (call(key), undefined))

const api = {
  ...Animated,
  ...Object.fromEntries(LAYOUT.map((name) => [name, builder(name)])),
  makeMutable,
  isSharedValue,
  useSharedValue,
  useDerivedValue,
  useAnimatedStyle,
  useAnimatedProps,
  useAnimatedReaction,
  useAnimatedRef,
  useAnimatedScrollHandler,
  useScrollOffset,
  useScrollViewOffset: useScrollOffset,
  useEvent,
  useHandler: () => ({ context: {}, doDependenciesDiffer: false, useWeb: false }),
  useComposedEventHandler: (handlers) => (e) => handlers.forEach((h) => h?.(e)),
  useFrameCallback,
  useAnimatedKeyboard,
  useAnimatedSensor,
  useReducedMotion: () => false,
  withTiming,
  withSpring,
  withDecay,
  withDelay,
  withSequence,
  withRepeat,
  withClamp,
  cancelAnimation,
  defineAnimation: worklet((_from, factory) => runWorklet(factory)),
  interpolate,
  interpolateColor,
  clamp,
  Extrapolation,
  Extrapolate: Extrapolation,
  Easing,
  ReduceMotion: { System: 'system', Always: 'always', Never: 'never' },
  KeyboardState: { UNKNOWN: 0, OPENING: 1, OPEN: 2, CLOSING: 3, CLOSED: 4 },
  SensorType: { ACCELEROMETER: 1, GYROSCOPE: 2, GRAVITY: 3, MAGNETIC_FIELD: 4, ROTATION: 5 },
  InterfaceOrientation: { ROTATION_0: 0, ROTATION_90: 90, ROTATION_180: 180, ROTATION_270: 270 },
  measure: worklet(() => null),
  scrollTo: worklet(() => {}),
  dispatchCommand: worklet(() => {}),
  setNativeProps: worklet(() => {}),
  getRelativeCoords: worklet(() => null),
  processColor: worklet((c) => c),
  convertToRGBA: worklet(() => [0, 0, 0, 1]),
  isColor: worklet((c) => typeof c === 'string'),
  ReducedMotionConfig: () => null,
  LayoutAnimationConfig: ({ children }) => children ?? null,
  PerformanceMonitor: () => null,
  SharedTransitionBoundary: ({ children }) => children ?? null,
  // CSS transitions and animations: the style as it is
  css: { create: (styles) => styles, keyframes: (frames) => frames },
  cubicBezier: () => 'ease',
  linear: () => 'linear',
  steps: () => 'linear',
  createCSSAnimatedComponent: createAnimatedComponent,
  useTimestamp: () => useSharedValue(0),
  ...Object.fromEntries(
    ['GentleSpringConfig', 'GentleSpringConfigWithDuration', 'Reanimated3DefaultSpringConfig', 'Reanimated3DefaultSpringConfigWithDuration', 'SnappySpringConfig', 'SnappySpringConfigWithDuration', 'WigglySpringConfig', 'WigglySpringConfigWithDuration'].map((name) => [name, {}]),
  ),
  IOSReferenceFrame: { XArbitraryZVertical: 0, XArbitraryCorrectedZVertical: 1, XMagneticNorthZVertical: 2, XTrueNorthZVertical: 3, Auto: 4 },
  PlatformColor: RN.PlatformColor,
  DynamicColorIOS: (colors) => colors.light,
  // deprecated in Reanimated 4, still exported: the same functions as react-native-worklets
  runOnJS,
  runOnUI,
  scheduleOnRN,
  executeOnUIRuntimeSync: worklets.executeOnUIRuntimeSync,
  createWorkletRuntime: worklets.createWorkletRuntime,
  isWorkletFunction: isWorklet,
}

export const reanimated = new Proxy(
  withNames(RARE, reanimatedFallback, { __esModule: true, default: Animated, ...api }),
  {
    get(t, key) {
      if (key in t || typeof key === 'symbol' || key === 'then') return t[key]
      t[key] = reanimatedFallback(key)
      return t[key]
    },
  },
)
