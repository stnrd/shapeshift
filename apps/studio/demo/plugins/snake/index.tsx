import { useEffect, useMemo, useRef, useState, type ComponentType } from 'react'
import { View, Text, Pressable, StyleSheet, PanResponder, Platform, useWindowDimensions } from 'react-native'
import { useData, useSafeAreaInsets } from '@shapeshift/runtime'
import type { Context } from 'cordis'

// Handheld LCD palette: four shades of pea green.
const SHELL = '#C9CFB6'
const LCD = '#9BB34C'
const LCD_DIM = '#8BA33F'
const DARK = '#1F3A16'
const MID = '#3E6224'
const MONO = Platform.select({ ios: 'Menlo', default: 'monospace' })

const COLS = 15
const ROWS = 19

type Pt = { x: number; y: number }
type Dir = 'up' | 'down' | 'left' | 'right'
type Status = 'ready' | 'playing' | 'paused' | 'over'

const STEP: Record<Dir, Pt> = { up: { x: 0, y: -1 }, down: { x: 0, y: 1 }, left: { x: -1, y: 0 }, right: { x: 1, y: 0 } }
const OPPOSITE: Record<Dir, Dir> = { up: 'down', down: 'up', left: 'right', right: 'left' }

type Game = { snake: Pt[]; dir: Dir; queue: Dir[]; food: Pt; score: number; ticks: number }

function placeFood(snake: Pt[]): Pt {
  const taken = new Set(snake.map((p) => p.y * COLS + p.x))
  const free: number[] = []
  for (let i = 0; i < COLS * ROWS; i++) if (!taken.has(i)) free.push(i)
  const i = free[Math.floor(Math.random() * free.length)] ?? 0
  return { x: i % COLS, y: Math.floor(i / COLS) }
}

function newGame(): Game {
  const y = Math.floor(ROWS / 2)
  const snake = [{ x: 6, y }, { x: 5, y }, { x: 4, y }]
  return { snake, dir: 'right', queue: [], food: placeFood(snake), score: 0, ticks: 0 }
}

// Every 5 points the snake moves one step faster.
function level(score: number) {
  return Math.floor(score / 5) + 1
}
function speed(score: number) {
  return Math.max(55, 180 - (level(score) - 1) * 18)
}

// ───────────────────────── Game screen ─────────────────────────

function Snake() {
  const insets = useSafeAreaInsets()
  const { width, height } = useWindowDimensions()
  const [best, setBest] = useData('snake.best', { version: 1, initial: 0 })
  const game = useRef<Game>(newGame())
  const [status, setStatus] = useState<Status>('ready')
  const [, setFrame] = useState(0)
  const statusRef = useRef(status)
  statusRef.current = status
  const bestRef = useRef(best)
  bestRef.current = best
  const fired = useRef(false)

  const cell = Math.floor(Math.min((width - 56) / COLS, (height - 440) / ROWS))
  const boardW = cell * COLS
  const boardH = cell * ROWS

  function steer(d: Dir) {
    const s = statusRef.current
    if (s === 'ready' || s === 'over') {
      if (s === 'over') game.current = newGame()
      game.current.queue = d === 'left' ? [] : [d]
      statusRef.current = 'playing'
      setStatus('playing')
      return
    }
    if (s !== 'playing') return
    const g = game.current
    const last = g.queue[g.queue.length - 1] ?? g.dir
    if (d === last || d === OPPOSITE[last] || g.queue.length >= 2) return
    g.queue.push(d)
  }

  function start() {
    if (statusRef.current === 'over') game.current = newGame()
    statusRef.current = 'playing'
    setStatus('playing')
  }

  // Game loop
  useEffect(() => {
    if (status !== 'playing') return
    let timer: ReturnType<typeof setTimeout>
    const tick = () => {
      const g = game.current
      const next = g.queue.shift()
      if (next) g.dir = next
      const head = g.snake[0]
      const h = { x: head.x + STEP[g.dir].x, y: head.y + STEP[g.dir].y }
      const eats = h.x === g.food.x && h.y === g.food.y
      const body = eats ? g.snake : g.snake.slice(0, -1)
      if (h.x < 0 || h.y < 0 || h.x >= COLS || h.y >= ROWS || body.some((p) => p.x === h.x && p.y === h.y)) {
        setStatus('over')
        if (g.score > bestRef.current) setBest(g.score)
        setFrame((f) => f + 1)
        return
      }
      g.snake = [h, ...body]
      g.ticks += 1
      if (eats) {
        g.score += 1
        g.food = placeFood(g.snake)
      }
      setFrame((f) => f + 1)
      timer = setTimeout(tick, speed(g.score))
    }
    timer = setTimeout(tick, speed(game.current.score))
    return () => clearTimeout(timer)
  }, [status])

  const pan = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderGrant: () => {
          fired.current = false
        },
        onPanResponderMove: (_, gs) => {
          if (fired.current) return
          if (Math.abs(gs.dx) < 18 && Math.abs(gs.dy) < 18) return
          fired.current = true
          steer(Math.abs(gs.dx) > Math.abs(gs.dy) ? (gs.dx > 0 ? 'right' : 'left') : gs.dy > 0 ? 'down' : 'up')
        },
        onPanResponderRelease: (_, gs) => {
          if (!fired.current && Math.abs(gs.dx) < 8 && Math.abs(gs.dy) < 8) {
            const s = statusRef.current
            if (s === 'playing') setStatus('paused')
            else start()
          }
        },
      }),
    [],
  )

  const g = game.current
  const shownBest = Math.max(best, status === 'over' ? g.score : 0)

  return (
    <View style={[styles.root, { paddingTop: insets.top + 16, paddingBottom: insets.bottom + 16 }]}>
      <View style={[styles.bezel, { width: boardW + 28 }]}>
        <View style={styles.scoreRow}>
          <Text style={styles.score}>{String(g.score).padStart(4, '0')}</Text>
          <Text style={styles.best}>LV {level(g.score)}  ·  BEST {String(shownBest).padStart(4, '0')}</Text>
        </View>
        <View {...pan.panHandlers} style={[styles.board, { width: boardW, height: boardH }]}>
          {/* faint pixel grid */}
          {Array.from({ length: ROWS }).map((_, y) =>
            y % 2 === 0 ? <View key={y} style={{ position: 'absolute', left: 0, right: 0, top: y * cell, height: cell, backgroundColor: LCD_DIM, opacity: 0.25 }} /> : null,
          )}
          <View style={[styles.food, { left: g.food.x * cell + cell * 0.2, top: g.food.y * cell + cell * 0.2, width: cell * 0.6, height: cell * 0.6 }]} />
          {g.snake.map((p, i) => (
            <View
              key={i}
              style={{
                position: 'absolute',
                left: p.x * cell + 1,
                top: p.y * cell + 1,
                width: cell - 2,
                height: cell - 2,
                backgroundColor: `hsl(${(i * 24 + g.ticks * 8) % 360}, 90%, ${i === 0 ? 45 : 52}%)`,
                borderWidth: i === 0 ? 2 : 0,
                borderColor: DARK,
                borderRadius: i === 0 ? cell * 0.3 : 2,
              }}
            />
          ))}
          {status !== 'playing' && (
            <View style={styles.overlay} pointerEvents="none">
              <Text style={styles.overlayTitle}>{status === 'over' ? 'GAME OVER' : status === 'paused' ? 'PAUSED' : 'SNAKE'}</Text>
              {status === 'over' && g.score > 0 && g.score >= best && <Text style={styles.overlayLine}>New best!</Text>}
              <Text style={styles.overlayLine}>{status === 'paused' ? 'Tap to carry on' : 'Swipe or tap to start'}</Text>
            </View>
          )}
        </View>
      </View>

      <View style={styles.controls}>
        <View style={styles.dpad}>
          <Pad dir="up" onPress={steer} style={{ left: 56, top: 0 }} />
          <Pad dir="left" onPress={steer} style={{ left: 0, top: 56 }} />
          <Pad dir="right" onPress={steer} style={{ left: 112, top: 56 }} />
          <Pad dir="down" onPress={steer} style={{ left: 56, top: 112 }} />
          <View style={[styles.padCenter]} />
        </View>
        <Pressable
          onPress={() => (status === 'playing' ? setStatus('paused') : start())}
          style={({ pressed }) => [styles.action, pressed && { transform: [{ scale: 0.94 }] }]}
        >
          <Text style={styles.actionText}>{status === 'playing' ? 'Pause' : status === 'paused' ? 'Resume' : status === 'over' ? 'Again' : 'Start'}</Text>
        </Pressable>
      </View>
    </View>
  )
}

const ARROW: Record<Dir, string> = { up: '▲', down: '▼', left: '◀', right: '▶' }

function Pad({ dir, onPress, style }: { dir: Dir; onPress: (d: Dir) => void; style: object }) {
  return (
    <Pressable
      onPressIn={() => onPress(dir)}
      accessibilityLabel={dir}
      style={({ pressed }) => [styles.pad, style, pressed && { backgroundColor: '#11140E' }]}
    >
      <Text style={styles.padArrow}>{ARROW[dir]}</Text>
    </Pressable>
  )
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: SHELL, alignItems: 'center', justifyContent: 'space-between' },
  bezel: { backgroundColor: '#4A4F55', borderRadius: 18, borderBottomRightRadius: 44, padding: 14, paddingTop: 10 },
  scoreRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', paddingHorizontal: 2, paddingBottom: 8 },
  score: { fontFamily: MONO, fontSize: 22, fontWeight: '700', color: '#E4E8D6', letterSpacing: 2 },
  best: { fontFamily: MONO, fontSize: 12, color: '#AEB3A2', letterSpacing: 1.5 },
  board: { backgroundColor: LCD, borderRadius: 4, overflow: 'hidden' },
  food: { position: 'absolute', backgroundColor: DARK, transform: [{ rotate: '45deg' }] },
  overlay: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(155,179,76,0.72)' },
  overlayTitle: { fontFamily: MONO, fontSize: 32, fontWeight: '900', color: DARK, letterSpacing: 4 },
  overlayLine: { fontFamily: MONO, fontSize: 13, color: DARK, marginTop: 8 },

  controls: { width: '100%', flexDirection: 'row', alignItems: 'center', justifyContent: 'space-around', paddingHorizontal: 12 },
  dpad: { width: 168, height: 168 },
  pad: { position: 'absolute', width: 56, height: 56, backgroundColor: '#24282B', alignItems: 'center', justifyContent: 'center', borderRadius: 8 },
  padCenter: { position: 'absolute', left: 56, top: 56, width: 56, height: 56, backgroundColor: '#24282B' },
  padArrow: { color: '#5D646A', fontSize: 18 },
  action: { width: 86, height: 86, borderRadius: 43, backgroundColor: '#8E1F4A', alignItems: 'center', justifyContent: 'center', transform: [{ rotate: '-18deg' }] },
  actionText: { fontFamily: MONO, color: '#F1E4EA', fontSize: 14, fontWeight: '700', letterSpacing: 1 },
})

// ───────────────────────── Library icon ─────────────────────────

type LibraryApp = { title: string; screen: string; category: string; Icon: ComponentType<{ size: number }> }

const ICON_SNAKE: Pt[] = [{ x: 1, y: 1 }, { x: 2, y: 1 }, { x: 3, y: 1 }, { x: 3, y: 2 }, { x: 3, y: 3 }, { x: 2, y: 3 }, { x: 1, y: 3 }, { x: 1, y: 4 }]

function AppIcon({ size }: { size: number }) {
  const c = size / 6.4
  const o = (size - c * 5) / 2
  return (
    <View style={{ width: size, height: size, borderRadius: size * 0.24, backgroundColor: LCD, overflow: 'hidden' }}>
      {ICON_SNAKE.map((p, i) => (
        <View key={i} style={{ position: 'absolute', left: o + p.x * c, top: o + p.y * c - c * 0.5, width: c - 1, height: c - 1, backgroundColor: i === ICON_SNAKE.length - 1 ? DARK : MID, borderRadius: 1 }} />
      ))}
      <View style={{ position: 'absolute', left: o + 4 * c + c * 0.2, top: o + 4 * c - c * 0.3, width: c * 0.6, height: c * 0.6, backgroundColor: DARK, transform: [{ rotate: '45deg' }] }} />
    </View>
  )
}

export default {
  name: 'snake',
  inject: ['ui'],
  apply(ctx: Context) {
    ctx.ui.screen('snake', Snake, { title: 'Snake', background: SHELL })
    const apps = ctx.ui.store<Record<string, LibraryApp>>('library.apps', {})
    // Put this app in the library. Updates replace the entry; it is never removed, so swapping
    // in a new version can't make the app disappear.
    const entry: LibraryApp = { title: 'Snake', screen: 'snake', category: 'Games', Icon: AppIcon }
    apps.set((a) => ({ ...a, 'snake': entry }))
  },
}
