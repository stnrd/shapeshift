import { useEffect, useMemo, useRef, useState, type ComponentType } from 'react'
import { View, Text, StyleSheet, Animated, Easing, type GestureResponderEvent, type LayoutChangeEvent } from 'react-native'
import { useSafeAreaInsets } from '@shapeshift/runtime'
import type { Context } from 'cordis'

const NIGHT = '#0A0B1E'
const SKYLINE = '#05060F'

type Shot = { id: number; x: number; y: number; fromY: number; hue: number; kind: 'peony' | 'ring' | 'willow' }

const KINDS: Shot['kind'][] = ['peony', 'peony', 'ring', 'willow']
const SAMPLES = [0, 0.15, 0.3, 0.45, 0.6, 0.8, 1]
const easeOut = (t: number) => 1 - Math.pow(1 - t, 3)

// ───────────────────────── One firework ─────────────────────────

function Firework({ shot, onDone }: { shot: Shot; onDone: (id: number) => void }) {
  const rise = useRef(new Animated.Value(0)).current
  const burst = useRef(new Animated.Value(0)).current
  const riseMs = Math.max(450, Math.min(900, (shot.fromY - shot.y) * 1.3))

  const particles = useMemo(() => {
    const n = shot.kind === 'ring' ? 32 : shot.kind === 'willow' ? 26 : 38
    return Array.from({ length: n }, (_, i) => {
      const a = (i / n) * Math.PI * 2 + Math.random() * 0.2
      const r = shot.kind === 'ring' ? 120 : shot.kind === 'willow' ? 80 + Math.random() * 40 : 50 + Math.random() * 90
      const gravity = shot.kind === 'willow' ? 160 : 70
      const dx = Math.cos(a) * r
      const dy = Math.sin(a) * r
      const hue = (shot.hue + (Math.random() * 40 - 20) + 360) % 360
      return {
        key: i,
        size: 3 + Math.random() * 2.5,
        color: Math.random() < 0.15 ? '#FFF6E0' : `hsl(${hue}, 100%, ${shot.kind === 'willow' ? 62 : 66}%)`,
        x: SAMPLES.map((t) => dx * easeOut(t)),
        y: SAMPLES.map((t) => dy * easeOut(t) + gravity * t * t),
      }
    })
  }, [shot])

  useEffect(() => {
    Animated.sequence([
      Animated.timing(rise, { toValue: 1, duration: riseMs, easing: Easing.out(Easing.quad), useNativeDriver: true }),
      Animated.timing(burst, { toValue: 1, duration: shot.kind === 'willow' ? 2000 : 1500, easing: Easing.linear, useNativeDriver: true }),
    ]).start(() => onDone(shot.id))
  }, [])

  const rocketY = rise.interpolate({ inputRange: [0, 1], outputRange: [shot.fromY, shot.y] })
  const rocketOpacity = rise.interpolate({ inputRange: [0, 0.98, 1], outputRange: [1, 1, 0] })
  const flashScale = burst.interpolate({ inputRange: [0, 0.08, 0.3], outputRange: [0.2, 1.4, 2], extrapolate: 'clamp' })
  const flashOpacity = burst.interpolate({ inputRange: [0, 0.04, 0.25], outputRange: [0, 0.55, 0], extrapolate: 'clamp' })
  const sparkOpacity = burst.interpolate({ inputRange: [0, 0.02, 0.6, 1], outputRange: [0, 1, 0.85, 0] })

  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      <Animated.View style={[styles.rocket, { left: shot.x - 2, opacity: rocketOpacity, transform: [{ translateY: rocketY }] }]}>
        <View style={styles.rocketHead} />
        <View style={[styles.rocketTrail, { backgroundColor: `hsla(${shot.hue}, 100%, 75%, 0.35)` }]} />
      </Animated.View>

      <Animated.View
        style={[
          styles.flash,
          { left: shot.x - 60, top: shot.y - 60, backgroundColor: `hsl(${shot.hue}, 100%, 80%)`, opacity: flashOpacity, transform: [{ scale: flashScale }] },
        ]}
      />

      {particles.map((p) => (
        <Animated.View
          key={p.key}
          style={{
            position: 'absolute',
            left: shot.x - p.size / 2,
            top: shot.y - p.size / 2,
            width: p.size,
            height: p.size,
            borderRadius: p.size / 2,
            backgroundColor: p.color,
            opacity: sparkOpacity,
            transform: [
              { translateX: burst.interpolate({ inputRange: SAMPLES, outputRange: p.x }) },
              { translateY: burst.interpolate({ inputRange: SAMPLES, outputRange: p.y }) },
            ],
          }}
        />
      ))}
    </View>
  )
}

// ───────────────────────── Screen ─────────────────────────

const STARS = Array.from({ length: 46 }, (_, i) => ({ key: i, x: Math.random(), y: Math.random() * 0.75, s: Math.random() < 0.2 ? 2 : 1, o: 0.25 + Math.random() * 0.5 }))
const BUILDINGS = [38, 64, 46, 92, 54, 30, 78, 50, 110, 42, 66, 36, 84, 48, 58]

function Fireworks() {
  const insets = useSafeAreaInsets()
  const [size, setSize] = useState({ w: 0, h: 0 })
  const [shots, setShots] = useState<Shot[]>([])
  const [launched, setLaunched] = useState(0)
  const nextId = useRef(1)
  const hint = useRef(new Animated.Value(1)).current

  function launch(e: GestureResponderEvent) {
    const { locationX, locationY } = e.nativeEvent
    if (shots.length > 7) return // keep it smooth on older phones
    const shot: Shot = {
      id: nextId.current++,
      x: locationX,
      y: Math.min(locationY, size.h - 120),
      fromY: size.h,
      hue: Math.floor(Math.random() * 360),
      kind: KINDS[Math.floor(Math.random() * KINDS.length)],
    }
    setShots((s) => [...s, shot])
    if (launched === 0) Animated.timing(hint, { toValue: 0, duration: 600, useNativeDriver: true }).start()
    setLaunched((n) => n + 1)
  }

  return (
    <View
      style={styles.root}
      onLayout={(e: LayoutChangeEvent) => setSize({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height })}
      onStartShouldSetResponder={() => true}
      onResponderGrant={launch}
    >
      <View pointerEvents="none" style={StyleSheet.absoluteFill}>
        {STARS.map((s) => (
          <View key={s.key} style={{ position: 'absolute', left: s.x * size.w, top: s.y * size.h, width: s.s, height: s.s, borderRadius: 1, backgroundColor: '#FFFFFF', opacity: s.o }} />
        ))}
      </View>

      {shots.map((s) => (
        <Firework key={s.id} shot={s} onDone={(id) => setShots((all) => all.filter((x) => x.id !== id))} />
      ))}

      <View pointerEvents="none" style={[styles.skyline, { paddingBottom: insets.bottom }]}>
        {BUILDINGS.map((h, i) => (
          <View key={i} style={{ flex: 1, height: h, backgroundColor: SKYLINE, marginHorizontal: -0.5 }} />
        ))}
      </View>

      <Animated.View pointerEvents="none" style={[styles.hintWrap, { opacity: hint }]}>
        <Text style={styles.hint}>Tap the sky to launch</Text>
      </Animated.View>

      {launched > 0 && (
        <View pointerEvents="none" style={[styles.countWrap, { bottom: insets.bottom + 14 }]}>
          <Text style={styles.count}>{new Intl.NumberFormat().format(launched)} launched</Text>
        </View>
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: NIGHT, overflow: 'hidden' },
  rocket: { position: 'absolute', top: 0, width: 4, alignItems: 'center' },
  rocketHead: { width: 4, height: 4, borderRadius: 2, backgroundColor: '#FFF6E0' },
  rocketTrail: { width: 2, height: 34, borderRadius: 1 },
  flash: { position: 'absolute', width: 120, height: 120, borderRadius: 60 },
  skyline: { position: 'absolute', left: 0, right: 0, bottom: 0, flexDirection: 'row', alignItems: 'flex-end', backgroundColor: 'transparent' },
  hintWrap: { position: 'absolute', left: 0, right: 0, top: '42%', alignItems: 'center' },
  hint: { color: '#C9C6E8', fontSize: 17, fontWeight: '300', letterSpacing: 3, textTransform: 'uppercase' },
  countWrap: { position: 'absolute', right: 16 },
  count: { color: '#4B4A70', fontSize: 12, letterSpacing: 1 },
})

// ───────────────────────── Library icon ─────────────────────────

type LibraryApp = { title: string; screen: string; category: string; Icon: ComponentType<{ size: number }> }

const RAYS = [0, 30, 60, 90, 120, 150]
const ICON_COLORS = ['#FF5A8A', '#FFC24B', '#6CE3FF', '#FF5A8A', '#FFC24B', '#6CE3FF']

function AppIcon({ size }: { size: number }) {
  const u = size / 64
  return (
    <View style={{ width: size, height: size, borderRadius: size * 0.24, backgroundColor: NIGHT, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' }}>
      {RAYS.map((deg, i) => (
        <View
          key={deg}
          style={{ position: 'absolute', width: 40 * u, height: 2.5 * u, borderRadius: 2 * u, backgroundColor: ICON_COLORS[i], transform: [{ rotate: `${deg}deg` }] }}
        />
      ))}
      <View style={{ width: 12 * u, height: 12 * u, borderRadius: 6 * u, backgroundColor: NIGHT }} />
      <View style={{ position: 'absolute', width: 5 * u, height: 5 * u, borderRadius: 3 * u, backgroundColor: '#FFF6E0' }} />
    </View>
  )
}

export default {
  name: 'fireworks',
  inject: ['ui'],
  apply(ctx: Context) {
    ctx.ui.screen('fireworks', Fireworks, { title: 'Fireworks', background: NIGHT })
    const apps = ctx.ui.store<Record<string, LibraryApp>>('library.apps', {})
    // Put this app in the library. Updates replace the entry; it is never removed, so swapping
    // in a new version can't make the app disappear.
    const entry: LibraryApp = { title: 'Fireworks', screen: 'fireworks', category: 'Entertainment', Icon: AppIcon }
    apps.set((a) => ({ ...a, fireworks: entry }))
  },
}
