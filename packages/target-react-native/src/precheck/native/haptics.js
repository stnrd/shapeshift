// react-native-haptic-feedback, mocked for the smoke test. The real package is a TurboModule.
// Here: every haptic does nothing, the device supports haptics and they are on, and pattern()
// throws on a bad character like the real one. <TouchableHaptic> is a plain Pressable.
import React from 'react'
import { Pressable } from 'react-native'
import { calls } from './modules.js'

const call = (name) => calls.push('haptics.' + name)
const STATUS = { vibrationEnabled: true, ringerMode: null }

const TYPES = [
  'selection', 'impactLight', 'impactMedium', 'impactHeavy', 'rigid', 'soft',
  'notificationSuccess', 'notificationWarning', 'notificationError', 'clockTick', 'contextClick',
  'keyboardPress', 'keyboardRelease', 'keyboardTap', 'longPress', 'textHandleMove', 'virtualKey',
  'virtualKeyRelease', 'effectClick', 'effectDoubleClick', 'effectHeavyClick', 'effectTick',
  'confirm', 'reject', 'gestureStart', 'gestureEnd', 'segmentTick', 'segmentFrequentTick',
  'toggleOn', 'toggleOff', 'dragStart', 'gestureThresholdActivate', 'gestureThresholdDeactivate',
  'noHaptics',
]
const HapticFeedbackTypes = Object.fromEntries(TYPES.map((t) => [t, t]))

let enabled = true
const api = {
  trigger: () => call('trigger'),
  impact: () => call('impact'),
  triggerPattern: () => call('triggerPattern'),
  stop: () => call('stop'),
  isSupported: () => true,
  getSystemHapticStatus: () => Promise.resolve(STATUS),
  setEnabled: (value) => { enabled = !!value },
  isEnabled: () => enabled,
  playAHAP: () => (call('playAHAP'), Promise.resolve()),
}
const playHaptic = () => (call('playHaptic'), Promise.resolve())

// Same notation, timing and presets as the real pattern() and Patterns.
const PATTERN_CHARS = new Set(['o', 'O', '.', '-', '='])
const STEP = { o: 100, O: 100, '.': 150, '-': 400, '=': 1000 }
function pattern(notation) {
  const events = []
  let time = 0
  ;[...String(notation)].forEach((ch, pos) => {
    if (!PATTERN_CHARS.has(ch)) throw new TypeError(`pattern(): invalid character "${ch}" at position ${pos}. Allowed characters are: o O . - =`)
  })
  for (const ch of String(notation)) {
    if (ch === 'o') events.push({ time, type: 'transient', intensity: 0.4, sharpness: 0.4 })
    if (ch === 'O') events.push({ time, type: 'transient', intensity: 1, sharpness: 0.8 })
    time += STEP[ch]
  }
  return events
}

const Patterns = {
  success: pattern('oO.O'), error: pattern('OO.OO'), warning: pattern('O.O'),
  heartbeat: pattern('oO--oO'), tripleClick: pattern('o.o.o'), notification: pattern('o-O=o'),
}

const useHaptics = () => ({ ...api, playHaptic })

function TouchableHaptic({ hapticType = 'impactMedium', hapticTrigger = 'onPressIn', hapticOptions, ...props }) {
  const wrap = (name) => (e) => {
    if (hapticTrigger === name) api.trigger(hapticType, hapticOptions)
    props[name]?.(e)
  }
  return React.createElement(Pressable, { ...props, onPressIn: wrap('onPressIn'), onPress: wrap('onPress'), onLongPress: wrap('onLongPress') })
}

const isRingerSilent = (status) => status?.ringerMode === 'silent'

export const haptics = {
  __esModule: true,
  default: api,
  ...api,
  HapticFeedbackTypes,
  Patterns,
  PATTERN_CHARS,
  pattern,
  playHaptic,
  useHaptics,
  TouchableHaptic,
  isRingerSilent,
}
