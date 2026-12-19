---
name: react-native-reanimated
description: How to animate in a plugin with react-native-reanimated v4, the version in this Studio. Covers items that fade or slide in and out, smooth list changes, springy presses, progress bars, animated SVG, and getting results back to React state. Load this before you import react-native-reanimated.
---

# Animations (react-native-reanimated v4)

The Studio has react-native-reanimated **v4** (with react-native-worklets 0.13). Not React
Native's `Animated` API: it still works but runs on the JS thread and stutters. Not v2/v3 code
that imports `runOnJS` from reanimated: in v4 that moved to react-native-worklets (`scheduleOnRN`).

Animation makes an app feel finished, but keep it short and purposeful: 150–300 ms, a list item
appearing or leaving, a press, a value changing. Not on every element, never blocking input.

## Rules

- Only import from `react-native-reanimated` itself (no subpaths).
- Animated components: `Animated.View`, `Animated.Text`, `Animated.ScrollView`, `Animated.FlatList`,
  `Animated.Image` (`import Animated from 'react-native-reanimated'`). Others via
  `Animated.createAnimatedComponent(X)`, created once at module level, not in a component.
- Functions you pass to `useAnimatedStyle`, `useAnimatedProps`, `useDerivedValue` and animation
  callbacks run on the **UI thread** (they are worklets; the Studio's compiler takes care of that).
  In them you may read and set shared values and do math, but **not** call `setState`, props,
  navigation or other JS functions directly: that crashes. Use `scheduleOnRN(fn, ...args)` from
  `react-native-worklets`.
- Read `sv.value` in worklets and event handlers, not during render (it isn't React state and
  won't re-render). Show numbers in `<Text>` from React state.
- Never assign to a shared value during render; do it in handlers, `useEffect` or worklets.

## Items that appear, disappear and move (layout animations)

The cheapest win: add `entering`, `exiting` and `layout` to the rows of a list. No shared values
needed.

```tsx
import Animated, { FadeIn, FadeOut, LinearTransition } from 'react-native-reanimated'

{items.map((item) => (
  <Animated.View key={item.id} entering={FadeIn.duration(200)} exiting={FadeOut.duration(150)} layout={LinearTransition}>
    <Row item={item} />
  </Animated.View>
))}
```

Other presets: `FadeInDown`, `FadeInUp`, `SlideInRight`, `SlideOutLeft`, `ZoomIn`, `ZoomOut`.
Modifiers: `.duration(ms)`, `.delay(ms)` (stagger with `.delay(index * 40)`, at most ~8 items),
`.springify()`. On `Animated.FlatList` use `itemLayoutAnimation={LinearTransition}`.

## A value that animates

```tsx
import { Pressable } from 'react-native'
import Animated, { useAnimatedStyle, useSharedValue, withSpring, withTiming } from 'react-native-reanimated'

function PressableCard({ children, onPress }: { children: React.ReactNode; onPress: () => void }) {
  const scale = useSharedValue(1)
  const style = useAnimatedStyle(() => ({ transform: [{ scale: scale.value }] }))
  return (
    <Pressable onPress={onPress} onPressIn={() => { scale.value = withTiming(0.97, { duration: 80 }) }} onPressOut={() => { scale.value = withSpring(1) }}>
      <Animated.View style={[styles.card, style]}>{children}</Animated.View>
    </Pressable>
  )
}
```

- `withTiming(to, { duration })`: fixed time (fades, colours, progress).
- `withSpring(to)`: natural motion (positions, scale). Tune with `{ damping, stiffness }` or `{ duration, dampingRatio }`.
- `withDelay(ms, anim)`, `withSequence(a, b, ...)`, `withRepeat(anim, times, reverse)` (`-1` = forever; only for loading indicators).
- `cancelAnimation(sv)` stops it.
- `interpolate(v, [0, 1], [0, 200], Extrapolation.CLAMP)` maps a value; `interpolateColor(v, [0, 1], ['#ccc', '#0a84ff'])` for colours.

Follow React state with an effect:

```tsx
const width = useSharedValue(0)
useEffect(() => { width.value = withTiming(progress, { duration: 300 }) }, [progress])
const bar = useAnimatedStyle(() => ({ width: `${width.value * 100}%` }))
// <View style={styles.track}><Animated.View style={[styles.fill, bar]} /></View>
```

## When an animation ends: back to React

The callback of `withTiming`/`withSpring` is a worklet: call JS functions with `scheduleOnRN`.

```tsx
import { scheduleOnRN } from 'react-native-worklets'

const removeItem = (id: string) => setItems((list) => list.filter((i) => i.id !== id))
// ...
x.value = withTiming(-400, { duration: 200 }, (finished) => {
  if (finished) scheduleOnRN(removeItem, item.id)
})
```

## Animated SVG

```tsx
import Animated, { useAnimatedProps, useSharedValue, withTiming } from 'react-native-reanimated'
import Svg, { Circle } from 'react-native-svg'

const AnimatedCircle = Animated.createAnimatedComponent(Circle) // module level

function Ring({ progress }: { progress: number }) {
  const r = 50, c = 2 * Math.PI * r
  const p = useSharedValue(0)
  useEffect(() => { p.value = withTiming(progress, { duration: 500 }) }, [progress])
  const props = useAnimatedProps(() => ({ strokeDashoffset: c * (1 - p.value) }))
  return (
    <Svg width={120} height={120}>
      <AnimatedCircle cx={60} cy={60} r={r} stroke="#0a84ff" strokeWidth={10} fill="none" strokeDasharray={`${c} ${c}`} animatedProps={props} />
    </Svg>
  )
}
```

Dragging and swiping: see the react-native-gesture-handler skill.
