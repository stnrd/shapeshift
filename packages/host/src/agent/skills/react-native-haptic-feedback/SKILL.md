---
name: react-native-haptic-feedback
description: How to make the phone vibrate (haptic feedback) in a plugin with react-native-haptic-feedback v3, the version in this Studio. Covers taps on buttons, success and error feedback, intensity and custom patterns. Load this before you import react-native-haptic-feedback.
---

# Haptics (react-native-haptic-feedback v3)

The Studio has react-native-haptic-feedback **v3**. Not `expo-haptics`: that isn't in the Studio,
and its API (`Haptics.impactAsync(...)`) doesn't work here.

## Rules

- `import { trigger } from 'react-native-haptic-feedback'` (named imports; the default export has
  the same functions).
- Use haptics to confirm what the user did: a tap on an important button, a toggle, a saved item,
  an error. Not on every press, not on scroll, not in a loop or a timer.
- Call them in event handlers (`onPress`, after a save), never during render.
- Don't add a setting for it: haptics already follow the phone's system settings.

## Which type

| When | Type |
|---|---|
| A normal button tap | `impactLight` (or `impactMedium` for a main action) |
| Picking an item, moving a slider or picker one step | `selection` |
| A switch on / off | `toggleOn` / `toggleOff` |
| Something saved or done | `notificationSuccess` |
| Something needs attention | `notificationWarning` |
| Something failed (a wrong answer, an error) | `notificationError` |
| A long press that opens something | `longPress` (or `impactHeavy`) |

```tsx
import { Pressable, Text } from 'react-native'
import { trigger } from 'react-native-haptic-feedback'

function SaveButton({ onSave }: { onSave: () => boolean }) {
  return (
    <Pressable onPress={() => trigger(onSave() ? 'notificationSuccess' : 'notificationError')}>
      <Text>Save</Text>
    </Pressable>
  )
}
```

## A button that vibrates on its own

`TouchableHaptic` is a `Pressable` that triggers a haptic when it's pressed down (`onPressIn`).
It takes all `Pressable` props.

```tsx
import { Text } from 'react-native'
import { TouchableHaptic } from 'react-native-haptic-feedback'

<TouchableHaptic hapticType="impactMedium" onPress={() => setCount((n) => n + 1)}>
  <Text>Add one</Text>
</TouchableHaptic>
// hapticTrigger="onPress" or "onLongPress" to vibrate at another moment
```

## Intensity and patterns

- `impact('impactHeavy', 0.3)`: a type with your own strength (0 to 1).
- `triggerPattern(events)`: a sequence. Build it with `pattern('oO.O')`: `o` soft tap, `O` strong
  tap, `.` 150 ms pause, `-` 400 ms, `=` 1000 ms. Any other character throws.
- Ready-made patterns: `Patterns.success`, `.error`, `.warning`, `.heartbeat`, `.tripleClick`,
  `.notification`.
- Keep patterns short (under a second). Make the pattern at module level, not on every press.

```tsx
import { Patterns, pattern, triggerPattern } from 'react-native-haptic-feedback'

const LEVEL_UP = pattern('oO.O')
// onPress={() => triggerPattern(LEVEL_UP)}
// onPress={() => triggerPattern(Patterns.heartbeat)}
```

## Not available here

- `playAHAP` and `playHaptic` need `.ahap` files built into the app; plugins can't add those. Use
  `triggerPattern` instead.
- `useHaptics()` works, but the plain functions are simpler; use the hook only to pass the same
  options to every call.
