// react-native-gesture-handler v3, mocked for the smoke test. The real package recognises touches
// natively. Here: gesture hooks return what they were given, and <GestureDetector> is a View that
// the smoke test can press: one press runs the whole gesture (begin, activate, a move, deactivate,
// finalize) to the right on the "UI thread" (runWorklet, see reanimated.js), so a callback that calls a JS
// function without scheduleOnRN fails like on the phone. Buttons, ScrollView, FlatList, Switch,
// TextInput and the touchables are the React Native components. The v2 API (Gesture.Pan()...) works too.
// A pan is also swiped far and fast in every direction (the onSwipe* props, see smoke.ts), so the code
// behind "past -120" or "faster than 800" runs too.
// Every export of the real package must be a key of the mock (see reanimated.js).
import React from 'react'
import * as RN from 'react-native'
import { calls } from './modules.js'
import { runWorklet } from './reanimated.js'

const call = (name) => calls.push('gestures.' + name)

// One event with the fields of every gesture type, mid-gesture: moved right and down, zoomed in a bit.
const EVENT = {
  handlerTag: 1, numberOfPointers: 1, pointerType: 0, state: 4, oldState: 2,
  x: 120, y: 200, absoluteX: 120, absoluteY: 300,
  translationX: 60, translationY: 40, changeX: 6, changeY: 4, velocityX: 300, velocityY: 200,
  scale: 1.2, scaleChange: 1.02, focalX: 120, focalY: 200, velocity: 0.5,
  rotation: 0.3, rotationChange: 0.03, anchorX: 120, anchorY: 200, duration: 600,
  stylusData: undefined, allTouches: [], changedTouches: [], eventType: 1,
}

// A far, fast pan per direction, as the props the smoke test calls. Right comes last: where a swipe
// left and right undo each other, the screen ends as after the first, short one.
const SWIPES = { onSwipeLeft: [-1, 0], onSwipeUp: [0, -1], onSwipeDown: [0, 1], onSwipeRight: [1, 0] }
const swipeEvent = ([x, y]) => ({
  ...EVENT,
  x: 120 + 240 * x, y: 200 + 240 * y, absoluteX: 120 + 240 * x, absoluteY: 300 + 240 * y,
  translationX: 240 * x, translationY: 240 * y, changeX: 24 * x, changeY: 24 * y, velocityX: 1500 * x, velocityY: 1500 * y,
})

const TYPES = ['Pan', 'Tap', 'LongPress', 'Pinch', 'Rotation', 'Fling', 'Hover', 'Native', 'Manual', 'ForceTouch']

// v3: usePanGesture({ onUpdate, ... }) -> a gesture; useSimultaneousGestures(a, b) -> a composed one.
const hook = (type) => (config = {}) => ({ type, config })
const compose = (type) => (...gestures) => ({ type, gestures })

// v2: Gesture.Pan().minDistance(5).onUpdate(...) -> the same shape, callbacks renamed to v3's. v2 has
// onChange next to onUpdate, and gives onEnd and onFinalize whether the gesture succeeded.
const V2_CALLBACKS = { onBegin: 'onBegin', onStart: 'onActivate', onUpdate: 'onUpdate', onChange: 'onChange', onEnd: 'onDeactivate', onFinalize: 'onFinalize' }
function legacy(type) {
  return () => {
    const gesture = { type, config: {}, legacy: true }
    const chain = new Proxy(gesture, {
      get(t, key) {
        if (key in t || typeof key === 'symbol' || key === 'then') return t[key]
        return (...args) => {
          if (key in V2_CALLBACKS) t.config[V2_CALLBACKS[key]] = args[0]
          else if (key === 'runOnJS') t.config.runOnJS = args[0] !== false
          else if (key === 'enabled' || key === 'failOffsetX' || key === 'failOffsetY') t.config[key] = args[0]
          return chain
        }
      },
    })
    return chain
  }
}
const Gesture = {
  ...Object.fromEntries(TYPES.map((t) => [t, legacy(t)])),
  Simultaneous: compose('simultaneous'),
  Exclusive: compose('exclusive'),
  Race: compose('race'),
}

const singles = (g) => (!g ? [] : Array.isArray(g.gestures) ? g.gestures.flatMap(singles) : [g])

function runGesture(g, event = EVENT) {
  const c = g.config ?? {}
  if (c.enabled === false) return
  const run = (name) => {
    const cb = c[name]
    if (typeof cb !== 'function') return
    const args = [{ ...event }]
    if (g.legacy && (name === 'onDeactivate' || name === 'onFinalize')) args.push(true)
    if (c.runOnJS === true) cb(...args)
    else runWorklet(cb, ...args)
  }
  for (const name of ['onBegin', 'onActivate', 'onUpdate', ...(g.legacy ? ['onChange'] : []), 'onDeactivate', 'onFinalize']) run(name)
}

// The far swipes of the pans in `list`. Not in a direction the pan fails in (failOffsetX / failOffsetY).
function swipes(list) {
  const pans = list.filter((g) => g.type === 'Pan')
  return Object.fromEntries(
    Object.entries(SWIPES).flatMap(([prop, direction]) => {
      const able = pans.filter((g) => g.config?.[direction[0] ? 'failOffsetX' : 'failOffsetY'] === undefined)
      return able.length ? [[prop, () => (call('Pan'), able.forEach((g) => runGesture(g, swipeEvent(direction))))]] : []
    }),
  )
}

function GestureDetector({ gesture, children }) {
  const list = singles(gesture)
  return React.createElement(
    RN.View,
    { testID: 'GestureDetector:' + list.map((g) => g.type).join('+'), onPress: () => (call(list.map((g) => g.type).join('+')), list.forEach((g) => runGesture(g))), ...swipes(list) },
    children,
  )
}

// Old handler components (<PanGestureHandler>): their children, nothing recognised.
const passThrough = (name) => {
  const C = ({ children }) => children ?? null
  C.displayName = name
  return C
}
const button = (name) => {
  const C = React.forwardRef(({ onPress, onLongPress, onActiveStateChange, children, style, testID, enabled = true, ...rest }, ref) =>
    React.createElement(RN.Pressable, { ref, onPress: enabled ? onPress : undefined, onLongPress: enabled ? onLongPress : undefined, style, testID, accessibilityRole: rest.accessibilityRole ?? 'button' }, children),
  )
  C.displayName = name
  return C
}

const api = {
  GestureHandlerRootView: ({ children, style }) => React.createElement(RN.View, { style: style ?? { flex: 1 } }, children),
  GestureDetector,
  InterceptingGestureDetector: GestureDetector,
  VirtualGestureDetector: GestureDetector,
  GestureDetectorType: { Native: 0, Virtual: 1, Intercepting: 2 },
  Gesture,
  ...Object.fromEntries(TYPES.map((t) => ['use' + t + 'Gesture', hook(t)])),
  useSimultaneousGestures: compose('simultaneous'),
  useExclusiveGestures: compose('exclusive'),
  useCompetingGestures: compose('competing'),
  GestureStateManager: { begin: () => {}, activate: () => {}, fail: () => {}, deactivate: () => {}, end: () => {} },
  ...Object.fromEntries(['RawButton', 'BaseButton', 'RectButton', 'BorderlessButton', 'Touchable'].flatMap((n) => [[n, button(n)], ['Legacy' + n, button(n)]])),
  Pressable: RN.Pressable,
  LegacyPressable: RN.Pressable,
  ScrollView: RN.ScrollView,
  LegacyScrollView: RN.ScrollView,
  FlatList: RN.FlatList,
  LegacyFlatList: RN.FlatList,
  Switch: RN.Switch,
  LegacySwitch: RN.Switch,
  TextInput: RN.TextInput,
  LegacyTextInput: RN.TextInput,
  RefreshControl: RN.RefreshControl,
  LegacyRefreshControl: RN.RefreshControl,
  LegacyText: RN.Text,
  LegacyDrawerLayoutAndroid: passThrough('DrawerLayoutAndroid'),
  TouchableOpacity: RN.TouchableOpacity,
  TouchableHighlight: RN.TouchableHighlight,
  TouchableWithoutFeedback: RN.TouchableWithoutFeedback,
  TouchableNativeFeedback: RN.TouchableOpacity,
  ...Object.fromEntries(TYPES.map((t) => [t + 'GestureHandler', passThrough(t + 'GestureHandler')])),
  NativeViewGestureHandler: passThrough('NativeViewGestureHandler'),
  legacy_createNativeWrapper: (Component) => Component,
  Directions: { RIGHT: 1, LEFT: 2, UP: 4, DOWN: 8 },
  State: { UNDETERMINED: 0, FAILED: 1, BEGAN: 2, CANCELLED: 3, ACTIVE: 4, END: 5 },
  PointerType: { TOUCH: 0, STYLUS: 1, MOUSE: 2, KEY: 3, OTHER: 4 },
  MouseButton: { LEFT: 1, RIGHT: 2, MIDDLE: 4, BUTTON_4: 8, BUTTON_5: 16, ALL: 31 },
  HoverEffect: { NONE: 0, LIFT: 1, HIGHLIGHT: 2 },
}

export const gestureHandler = new Proxy(
  { __esModule: true, default: api, ...api },
  {
    get(t, key) {
      if (key in t || typeof key === 'symbol' || key === 'then') return t[key]
      t[key] = /^use[A-Z]/.test(key) ? hook(key) : /^[A-Z]/.test(key) ? passThrough(key) : () => (call(key), undefined)
      return t[key]
    },
  },
)
