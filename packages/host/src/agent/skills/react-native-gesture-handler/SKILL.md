---
name: react-native-gesture-handler
description: How to add swipes, drags, pinches, double taps and long presses to a plugin with react-native-gesture-handler v3, the version in this Studio. Covers swipe-to-delete rows, draggable cards, pinch to zoom, and gestures inside scrolling lists. Load this before you import react-native-gesture-handler.
---

# Gestures (react-native-gesture-handler v3)

The Studio has react-native-gesture-handler **v3**: gestures are hooks (`usePanGesture`, ...).
The v2 builder API (`Gesture.Pan().onUpdate(...)`) still works, but write v3. The app is already
wrapped in `GestureHandlerRootView`; don't add another one, except inside a React Native `<Modal>`:
on Android that is a separate view tree, where gestures do nothing without their own root. Wrap the
modal's content in `<GestureHandlerRootView style={{ flex: 1 }}>`.

For a plain tap use `Pressable` from react-native, not a tap gesture. Use gestures for what a
press can't do: swipe a row, drag, pinch, double tap.

## Rules

- Only import from `react-native-gesture-handler` itself. `Swipeable`, `ReanimatedSwipeable` and
  `DrawerLayout` live in subpaths and are not available: build a swipe row as below.
- Wrap exactly one view in `<GestureDetector gesture={g}>`. Move it with reanimated
  (`Animated.View` + `useAnimatedStyle`); see the react-native-reanimated skill.
- Callbacks (`onBegin`, `onActivate`, `onUpdate`, `onDeactivate`, `onFinalize`) run on the UI
  thread: set shared values there, and call `setState`, props or haptics with
  `scheduleOnRN(fn, ...args)` from `react-native-worklets`. Or add `runOnJS: true` to the config
  when a gesture only updates React state (no animation).
- Event fields are on the event itself: `e.translationX`, `e.velocityX`, `e.scale`, `e.x`.
- Inside a vertical `ScrollView`/`FlatList`, give horizontal gestures `activeOffsetX: [-10, 10]`
  and `failOffsetY: [-10, 10]` so scrolling still works.
- Always offer another way to do the same thing (a button or menu): gestures are invisible.

| Hook | For | Useful config | Event |
|---|---|---|---|
| `usePanGesture` | drag, swipe | `activeOffsetX`, `failOffsetY`, `minDistance` | `translationX/Y`, `velocityX/Y`, `changeX/Y` |
| `useTapGesture` | double tap | `numberOfTaps`, `maxDuration` | `x`, `y` |
| `useLongPressGesture` | press and hold | `minDuration` (ms) | `x`, `y`, `duration` |
| `usePinchGesture` | zoom | | `scale`, `focalX/Y` |
| `useRotationGesture` | rotate | | `rotation` (radians) |
| `useFlingGesture` | quick flick | `direction: Directions.LEFT` | |

Several at once on one view: `useSimultaneousGestures(pinch, rotate)`. One or the other:
`useExclusiveGestures(doubleTap, singleTap)` (the first wins if both match).

## Swipe a row to delete

```tsx
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler'
import Animated, { FadeOut, LinearTransition, useAnimatedStyle, useSharedValue, withSpring, withTiming } from 'react-native-reanimated'
import { scheduleOnRN } from 'react-native-worklets'

function SwipeRow({ title, onDelete }: { title: string; onDelete: () => void }) {
  const x = useSharedValue(0)
  const pan = usePanGesture({
    activeOffsetX: [-10, 10],
    failOffsetY: [-10, 10],
    onUpdate: (e) => { x.value = Math.min(0, e.translationX) },
    onDeactivate: (e) => {
      if (e.translationX < -120 || e.velocityX < -800) {
        x.value = withTiming(-500, { duration: 180 }, (done) => { if (done) scheduleOnRN(onDelete) })
      } else {
        x.value = withSpring(0)
      }
    },
  })
  const row = useAnimatedStyle(() => ({ transform: [{ translateX: x.value }] }))
  return (
    <Animated.View exiting={FadeOut.duration(150)} layout={LinearTransition} style={styles.wrap}>
      <View style={styles.behind}><Text style={styles.behindText}>Delete</Text></View>
      <GestureDetector gesture={pan}>
        <Animated.View style={[styles.row, row]}><Text>{title}</Text></Animated.View>
      </GestureDetector>
    </Animated.View>
  )
}

const styles = StyleSheet.create({
  wrap: { overflow: 'hidden' },
  behind: { ...StyleSheet.absoluteFill, backgroundColor: '#ff3b30', alignItems: 'flex-end', justifyContent: 'center', paddingRight: 20 },
  behindText: { color: '#fff', fontWeight: '600' },
  row: { backgroundColor: '#fff', paddingVertical: 14, paddingHorizontal: 16 },
})
```

## Drag a card, spring back

```tsx
const x = useSharedValue(0), y = useSharedValue(0)
const pan = usePanGesture({
  onUpdate: (e) => { x.value = e.translationX; y.value = e.translationY },
  onDeactivate: () => { x.value = withSpring(0); y.value = withSpring(0) },
})
const card = useAnimatedStyle(() => ({ transform: [{ translateX: x.value }, { translateY: y.value }, { rotate: `${x.value / 20}deg` }] }))
```

To keep the position after release, add the translation to a saved offset in `onDeactivate`
(`offset.value += e.translationX`) and use `offset.value + e.translationX` in `onUpdate`.

## Pinch to zoom

```tsx
const scale = useSharedValue(1), saved = useSharedValue(1)
const pinch = usePinchGesture({
  onUpdate: (e) => { scale.value = Math.min(4, Math.max(1, saved.value * e.scale)) },
  onDeactivate: () => { saved.value = scale.value },
})
const zoom = useAnimatedStyle(() => ({ transform: [{ scale: scale.value }] }))
// <GestureDetector gesture={pinch}><Animated.Image source={...} style={[styles.photo, zoom]} /></GestureDetector>
```

## Double tap (like) next to a single tap

```tsx
const doubleTap = useTapGesture({ numberOfTaps: 2, runOnJS: true, onActivate: () => setLiked(true) })
const singleTap = useTapGesture({ runOnJS: true, onActivate: () => openItem() })
const taps = useExclusiveGestures(doubleTap, singleTap)
// <GestureDetector gesture={taps}><View>...</View></GestureDetector>
```
