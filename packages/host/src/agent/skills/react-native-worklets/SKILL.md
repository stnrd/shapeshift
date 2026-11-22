---
name: react-native-worklets
description: How to call back into React from gesture callbacks and animation worklets with react-native-worklets 0.13 (scheduleOnRN), the version in this Studio. Load this before you import react-native-worklets, or when a precheck says "Tried to synchronously call a non-worklet function".
---

# UI-thread functions (react-native-worklets 0.13)

The Studio has react-native-worklets **0.13**, the engine under react-native-reanimated v4 and the
gesture callbacks of react-native-gesture-handler v3. You only need it for one thing: going back
from the UI thread to normal JS.

## Rules

- These run on the UI thread (worklets): the functions passed to `useAnimatedStyle`,
  `useAnimatedProps`, `useDerivedValue`, `useAnimatedReaction`, the callbacks of `withTiming` /
  `withSpring` / `withRepeat`, and gesture callbacks (`onBegin`, `onActivate`, `onUpdate`,
  `onDeactivate`, `onFinalize`). The Studio's compiler marks them, you don't write `'worklet'`
  for these.
- In a worklet you may: read and set shared values, start animations, do math, call other
  worklets. You may not call normal JS functions: `setState`, props like `onDelete`, navigation,
  `useData` setters, haptics. That crashes the app.
- Call those with `scheduleOnRN(fn, ...args)`. It runs `fn(...args)` on the JS thread a moment later.
  Pass the function itself, not a call: `scheduleOnRN(setCount, 3)`, not `scheduleOnRN(setCount(3))`.
- A helper you call from a worklet that only does math or sets shared values: put `'worklet'` as
  its first line.
- Don't use `runOnJS` (deprecated) or `runOnUI` unless you have a reason; `scheduleOnRN` covers
  plugins.

```tsx
import { useState } from 'react'
import { Text, View } from 'react-native'
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler'
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated'
import { scheduleOnRN } from 'react-native-worklets'
import { trigger } from 'react-native-haptic-feedback'

function clampX(x: number) {
  'worklet'
  return Math.max(-120, Math.min(120, x))
}

function Slider() {
  const [side, setSide] = useState<'left' | 'right' | null>(null)
  const x = useSharedValue(0)
  const pan = usePanGesture({
    onUpdate: (e) => { x.value = clampX(e.translationX) },
    onDeactivate: () => {
      if (Math.abs(x.value) > 80) {
        scheduleOnRN(setSide, x.value > 0 ? 'right' : 'left')
        scheduleOnRN(trigger, 'impactMedium')
      }
      x.value = withSpring(0)
    },
  })
  const knob = useAnimatedStyle(() => ({ transform: [{ translateX: x.value }] }))
  return (
    <View>
      <GestureDetector gesture={pan}><Animated.View style={[styles.knob, knob]} /></GestureDetector>
      <Text>{side ?? 'Drag the knob'}</Text>
    </View>
  )
}
```
