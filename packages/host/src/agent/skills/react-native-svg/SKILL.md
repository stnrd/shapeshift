---
name: react-native-svg
description: How to draw icons, shapes and simple charts in a plugin with react-native-svg v15, the version in this Studio. Covers an icon component, common icon paths, colours, progress rings and bar/line charts. Load this before you import react-native-svg, and whenever a screen needs icons.
---

# Icons and drawings (react-native-svg v15)

The Studio has react-native-svg **v15**. Use it for every icon: emoji and text symbols (✓, ✕, ➕,
🗑) look different on every phone and don't take your colours. Icon libraries such as
`react-native-vector-icons` or `@expo/vector-icons` are not in the Studio (they need native fonts).

## Rules

- `import Svg, { Path, Circle, Rect, Line, G } from 'react-native-svg'` (the default export is `Svg`).
- Svg's own `Text` clashes with React Native's: import it as `import { Text as SvgText } from 'react-native-svg'`.
  A string inside `<Svg>` must be in `<SvgText>`, like a string in a View must be in `<Text>`.
- Always set `width`, `height` and `viewBox`. Draw in the viewBox's units; `width`/`height` scale it.
- Pass colours as props (`stroke={color}`, `fill={color}`), from the same palette as the rest of
  the screen. Don't hard-code a colour inside an icon.
- An icon that does something goes inside a `Pressable` with `hitSlop` and an `accessibilityLabel`;
  the Svg itself isn't pressable.
- Only import from `react-native-svg` itself (no subpaths). `SvgUri`/`SvgXml` work but prefer
  drawing with elements.

## An icon component

One component per plugin, 24×24 outline icons (2px stroke, round caps), sized and coloured by props:

```tsx
import Svg, { Path } from 'react-native-svg'

const ICONS = {
  plus: 'M12 5v14M5 12h14',
  check: 'M5 12.5l4.5 4.5L19 7',
  close: 'M6 6l12 12M18 6L6 18',
  chevronRight: 'M9 6l6 6-6 6',
  chevronLeft: 'M15 6l-6 6 6 6',
  chevronDown: 'M6 9l6 6 6-6',
  trash: 'M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 002 2h6a2 2 0 002-2l1-12M9 7V4h6v3',
  edit: 'M4 20h4L19 9l-4-4L4 16v4zM13.5 6.5l4 4',
  search: 'M11 18a7 7 0 100-14 7 7 0 000 14zM20 20l-4-4',
  settings: 'M12 15a3 3 0 100-6 3 3 0 000 6zM19.4 15a1.7 1.7 0 00.3 1.8l.1.1a2 2 0 11-2.8 2.8l-.1-.1a1.7 1.7 0 00-1.8-.3 1.7 1.7 0 00-1 1.5V21a2 2 0 11-4 0v-.1a1.7 1.7 0 00-1.1-1.5 1.7 1.7 0 00-1.8.3l-.1.1a2 2 0 11-2.8-2.8l.1-.1a1.7 1.7 0 00.3-1.8 1.7 1.7 0 00-1.5-1H3a2 2 0 110-4h.1a1.7 1.7 0 001.5-1.1 1.7 1.7 0 00-.3-1.8l-.1-.1a2 2 0 112.8-2.8l.1.1a1.7 1.7 0 001.8.3H9a1.7 1.7 0 001-1.5V3a2 2 0 114 0v.1a1.7 1.7 0 001 1.5 1.7 1.7 0 001.8-.3l.1-.1a2 2 0 112.8 2.8l-.1.1a1.7 1.7 0 00-.3 1.8V9a1.7 1.7 0 001.5 1H21a2 2 0 110 4h-.1a1.7 1.7 0 00-1.5 1z',
  heart: 'M12 20s-7-4.4-7-10a4 4 0 017-2.6A4 4 0 0119 10c0 5.6-7 10-7 10z',
  star: 'M12 3l2.8 5.7 6.2.9-4.5 4.4 1 6.2L12 17.3 6.5 20.2l1-6.2L3 9.6l6.2-.9L12 3z',
  calendar: 'M4 6a2 2 0 012-2h12a2 2 0 012 2v13a2 2 0 01-2 2H6a2 2 0 01-2-2V6zM4 10h16M8 2v4M16 2v4',
  clock: 'M12 21a9 9 0 100-18 9 9 0 000 18zM12 7v5l3 2',
  home: 'M4 11l8-7 8 7v8a2 2 0 01-2 2h-3v-6H9v6H6a2 2 0 01-2-2v-8z',
  user: 'M12 12a4 4 0 100-8 4 4 0 000 8zM4 21a8 8 0 0116 0',
  bell: 'M6 16V11a6 6 0 1112 0v5l2 2H4l2-2zM10 20a2 2 0 004 0',
  share: 'M12 15V3M8 7l4-4 4 4M5 12v7a2 2 0 002 2h10a2 2 0 002-2v-7',
  more: 'M5 12h.01M12 12h.01M19 12h.01',
  info: 'M12 21a9 9 0 100-18 9 9 0 000 18zM12 11v5M12 8h.01',
  alert: 'M12 3l9.5 17h-19L12 3zM12 10v4M12 17h.01',
  list: 'M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01',
  chart: 'M4 20V10M10 20V4M16 20v-7M22 20H2',
  camera: 'M3 8a2 2 0 012-2h2l2-2h6l2 2h2a2 2 0 012 2v10a2 2 0 01-2 2H5a2 2 0 01-2-2V8zM12 16.5a3.5 3.5 0 100-7 3.5 3.5 0 000 7z',
  play: 'M7 4l13 8-13 8V4z',
  pause: 'M7 4v16M17 4v16',
  refresh: 'M20 11a8 8 0 10-2.3 5.7M20 4v7h-7',
} as const

export type IconName = keyof typeof ICONS

export function Icon({ name, size = 24, color = '#1c1c1e', strokeWidth = 2 }: { name: IconName; size?: number; color?: string; strokeWidth?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round">
      <Path d={ICONS[name]} />
    </Svg>
  )
}
```

Copy only the icons the plugin uses, and add your own in the same style (outline, 24 grid, a 2px
stroke). Use them in buttons, list rows, tab bars, empty states:

```tsx
<Pressable onPress={remove} hitSlop={10} accessibilityLabel="Delete">
  <Icon name="trash" size={20} color={colors.danger} />
</Pressable>
```

A filled variant (a selected star or heart): `fill={color}` instead of `fill="none"`.

## A progress ring

```tsx
import Svg, { Circle } from 'react-native-svg'

function Ring({ progress, size = 120, stroke = 12, color, track }: { progress: number; size?: number; stroke?: number; color: string; track: string }) {
  const r = (size - stroke) / 2
  const c = 2 * Math.PI * r
  const p = Math.min(Math.max(progress, 0), 1)
  return (
    <Svg width={size} height={size}>
      <Circle cx={size / 2} cy={size / 2} r={r} stroke={track} strokeWidth={stroke} fill="none" />
      <Circle cx={size / 2} cy={size / 2} r={r} stroke={color} strokeWidth={stroke} fill="none"
        strokeDasharray={`${c} ${c}`} strokeDashoffset={c * (1 - p)} strokeLinecap="round"
        transform={`rotate(-90 ${size / 2} ${size / 2})`} />
    </Svg>
  )
}
```

Put the number in the middle with a normal `<Text>` in an absolutely positioned View over the Svg.

## Charts

Draw simple charts yourself; chart libraries are usually not in the workspace. Scale values to
the drawing area, and guard against an empty list and a maximum of 0.

```tsx
import Svg, { Line, Path, Rect } from 'react-native-svg'

function Bars({ values, width, height, color }: { values: number[]; width: number; height: number; color: string }) {
  const max = Math.max(1, ...values)
  const gap = 6
  const w = values.length ? (width - gap * (values.length - 1)) / values.length : 0
  return (
    <Svg width={width} height={height}>
      {values.map((v, i) => {
        const h = (v / max) * height
        return <Rect key={i} x={i * (w + gap)} y={height - h} width={w} height={h} rx={4} fill={color} />
      })}
    </Svg>
  )
}

function Sparkline({ values, width, height, color }: { values: number[]; width: number; height: number; color: string }) {
  if (values.length < 2) return <Svg width={width} height={height}><Line x1={0} y1={height / 2} x2={width} y2={height / 2} stroke={color} /></Svg>
  const min = Math.min(...values)
  const span = Math.max(...values) - min || 1
  const d = values.map((v, i) => `${i ? 'L' : 'M'}${(i / (values.length - 1)) * width},${height - ((v - min) / span) * height}`).join(' ')
  return <Svg width={width} height={height}><Path d={d} stroke={color} strokeWidth={2} fill="none" strokeLinejoin="round" /></Svg>
}
```

Labels and axes: normal `<Text>` around the Svg is easier to lay out than `<SvgText>`. Get the
width from `useWindowDimensions()` or `onLayout`, not a fixed number.

To animate an Svg element, see the react-native-reanimated skill (`Animated.createAnimatedComponent(Circle)`
with `useAnimatedProps`).
