import { useEffect, useRef, useState } from 'react'
import { View, Text, Pressable, StyleSheet } from 'react-native'
import { useData, useSafeAreaInsets } from '@shapeshift/runtime'
import type { Context } from 'cordis'

const COLS = 21
const ROWS = 15
const BG = '#1f2f4a'
const INK = '#2b3a1f'
const LCD = '#c3d69b'

type P = { x: number; y: number }
type Dir = 'up' | 'down' | 'left' | 'right'
type Status = 'ready' | 'playing' | 'paused' | 'over'
type Settings = { level: number; walls: boolean }

const VEC: Record<Dir, P> = { up: { x: 0, y: -1 }, down: { x: 0, y: 1 }, left: { x: -1, y: 0 }, right: { x: 1, y: 0 } }
const OPP: Record<Dir, Dir> = { up: 'down', down: 'up', left: 'right', right: 'left' }

function initialSnake(): P[] {
  const y = Math.floor(ROWS / 2)
  return [{ x: 6, y }, { x: 5, y }, { x: 4, y }, { x: 3, y }, { x: 2, y }]
}

function randomFood(snake: P[]): P {
  while (true) {
    const p = { x: Math.floor(Math.random() * COLS), y: Math.floor(Math.random() * ROWS) }
    if (!snake.some(s => s.x === p.x && s.y === p.y)) return p
  }
}

function newGame() {
  const snake = initialSnake()
  return { snake, food: randomFood(snake), dir: 'right' as Dir, queue: [] as Dir[], score: 0 }
}

function Snake() {
  const [best, setBest] = useData('snake.best', { version: 1, initial: 0 })
  const [settings, setSettings] = useData('snake.settings', { version: 1, initial: { level: 5, walls: false } as Settings })
  const [status, setStatus] = useState<Status>('ready')
  const [, setFrame] = useState(0)
  const [blinkOn, setBlinkOn] = useState(true)
  const insets = useSafeAreaInsets()
  const game = useRef(newGame())
  const statusRef = useRef(status)
  statusRef.current = status
  const bestRef = useRef(best)
  bestRef.current = best

  const [width, setWidth] = useState(360)
  const cell = Math.floor((Math.min(width, 480) - 64) / COLS)
  const boardW = cell * COLS
  const boardH = cell * ROWS

  // Game loop
  useEffect(() => {
    if (status !== 'playing') return
    const speed = Math.max(40, 260 - settings.level * 24)
    const id = setInterval(() => {
      const g = game.current
      let dir = g.dir
      while (g.queue.length) {
        const d = g.queue.shift()!
        if (d !== dir && d !== OPP[dir]) { dir = d; break }
      }
      g.dir = dir
      const head = g.snake[0]
      let nx = head.x + VEC[dir].x
      let ny = head.y + VEC[dir].y
      let dead = false
      if (settings.walls) {
        if (nx < 0 || ny < 0 || nx >= COLS || ny >= ROWS) dead = true
      } else {
        nx = (nx + COLS) % COLS
        ny = (ny + ROWS) % ROWS
      }
      const eating = nx === g.food.x && ny === g.food.y
      const body = eating ? g.snake : g.snake.slice(0, -1)
      if (!dead && body.some(s => s.x === nx && s.y === ny)) dead = true
      if (dead) {
        if (g.score > bestRef.current) setBest(g.score)
        setStatus('over')
        return
      }
      g.snake = [{ x: nx, y: ny }, ...body]
      if (eating) {
        g.score += settings.level
        g.food = randomFood(g.snake)
      }
      setFrame(f => f + 1)
    }, speed)
    return () => clearInterval(id)
  }, [status, settings.level, settings.walls])

  // Blink the snake when it dies, like the original
  useEffect(() => {
    if (status !== 'over') { setBlinkOn(true); return }
    let n = 0
    const id = setInterval(() => {
      n++
      setBlinkOn(v => !v)
      if (n >= 7) { clearInterval(id); setBlinkOn(true) }
    }, 220)
    return () => clearInterval(id)
  }, [status])

  const turn = (d: Dir) => {
    if (statusRef.current !== 'playing') return
    const q = game.current.queue
    if (q.length < 3) q.push(d)
  }

  const center = () => {
    const s = statusRef.current
    if (s === 'playing') setStatus('paused')
    else if (s === 'paused') setStatus('playing')
    else {
      game.current = newGame()
      setFrame(f => f + 1)
      setStatus('playing')
    }
  }

  const turnRef = useRef(turn)
  turnRef.current = turn
  const centerRef = useRef(center)
  centerRef.current = center

  const touchStart = useRef<{ x: number; y: number } | null>(null)
  const onTouchStart = (e: any) => {
    const { pageX, pageY } = e.nativeEvent
    touchStart.current = { x: pageX, y: pageY }
  }
  const onTouchEnd = (e: any) => {
    const start = touchStart.current
    touchStart.current = null
    if (!start) return
    const dx = e.nativeEvent.pageX - start.x
    const dy = e.nativeEvent.pageY - start.y
    if (Math.abs(dx) < 12 && Math.abs(dy) < 12) {
      if (statusRef.current === 'playing' || statusRef.current === 'paused') centerRef.current()
      return
    }
    if (Math.abs(dx) > Math.abs(dy)) turnRef.current(dx > 0 ? 'right' : 'left')
    else turnRef.current(dy > 0 ? 'down' : 'up')
  }

  const g = game.current
  const showSnake = status !== 'ready' && blinkOn
  const pad = (n: number) => ('0000' + n).slice(-4)

  const keys: { label: string; sub?: string; onPress?: () => void }[] = [
    { label: '1' }, { label: '2', sub: '▲', onPress: () => turn('up') }, { label: '3' },
    { label: '4', sub: '◀', onPress: () => turn('left') }, { label: '5', sub: status === 'playing' ? 'pause' : 'start', onPress: center }, { label: '6', sub: '▶', onPress: () => turn('right') },
    { label: '7' }, { label: '8', sub: '▼', onPress: () => turn('down') }, { label: '9' },
    { label: '*' }, { label: '0' }, { label: '#' },
  ]

  return (
    <View style={[styles.phone, { paddingTop: insets.top + 16 }]} onLayout={e => setWidth(e.nativeEvent.layout.width)}>
      <Text style={styles.brand}>NOKIA</Text>

      <View style={styles.bezel}>
        <View style={styles.lcd}>
          <View style={[styles.header, { width: boardW }]}>
            <Text style={styles.lcdText}>{pad(status === 'ready' ? 0 : g.score)}</Text>
            <Text style={styles.lcdText}>HI {pad(best)}</Text>
          </View>
          <View
            onTouchStart={onTouchStart}
            onTouchEnd={onTouchEnd}
            style={[
              styles.board,
              { width: boardW + 4, height: boardH + 4 },
              !settings.walls && styles.boardDashed,
            ]}
          >
            {showSnake && g.snake.map((s, i) => (
              <View
                key={i}
                style={[
                  styles.pixel,
                  { left: s.x * cell + 1, top: s.y * cell + 1, width: cell - 2, height: cell - 2 },
                  i === 0 && { borderRadius: 2 },
                ]}
              />
            ))}
            {status !== 'ready' && (
              <View
                style={[
                  styles.food,
                  {
                    left: g.food.x * cell + cell * 0.2,
                    top: g.food.y * cell + cell * 0.2,
                    width: cell * 0.6,
                    height: cell * 0.6,
                  },
                ]}
              />
            )}

            {status === 'ready' && (
              <View style={styles.overlay}>
                <Text style={styles.title}>SNAKE</Text>
                <View style={styles.row}>
                  <Pressable style={styles.lcdBtn} onPress={() => setSettings({ ...settings, level: Math.max(1, settings.level - 1) })}>
                    <Text style={styles.lcdText}>◀</Text>
                  </Pressable>
                  <Text style={[styles.lcdText, { width: 90, textAlign: 'center' }]}>Level {settings.level}</Text>
                  <Pressable style={styles.lcdBtn} onPress={() => setSettings({ ...settings, level: Math.min(9, settings.level + 1) })}>
                    <Text style={styles.lcdText}>▶</Text>
                  </Pressable>
                </View>
                <Pressable style={styles.lcdBtn} onPress={() => setSettings({ ...settings, walls: !settings.walls })}>
                  <Text style={styles.lcdText}>Walls: {settings.walls ? 'on' : 'off'}</Text>
                </Pressable>
                <Pressable style={[styles.lcdBtn, styles.startBtn]} onPress={center}>
                  <Text style={styles.lcdText}>Start</Text>
                </Pressable>
              </View>
            )}

            {status === 'paused' && (
              <View style={styles.overlay}>
                <Text style={styles.title}>PAUSED</Text>
                <Text style={styles.lcdSmall}>Tap or press 5</Text>
              </View>
            )}

            {status === 'over' && blinkOn && (
              <View style={[styles.overlay, { backgroundColor: 'transparent' }]}>
                <View style={styles.overBox}>
                  <Text style={styles.title}>GAME OVER</Text>
                  <Text style={styles.lcdText}>Score: {g.score}</Text>
                  {g.score > 0 && g.score >= best && <Text style={styles.lcdSmall}>New high score!</Text>}
                  <Pressable style={[styles.lcdBtn, styles.startBtn]} onPress={() => setStatus('ready')}>
                    <Text style={styles.lcdText}>Menu</Text>
                  </Pressable>
                </View>
              </View>
            )}
          </View>
          <Text style={styles.lcdSmall}>Swipe on the screen or use 2 4 6 8</Text>
        </View>
      </View>

      <View style={styles.keypad}>
        {keys.map(k => (
          <Pressable
            key={k.label}
            onPressIn={k.onPress}
            style={({ pressed }) => [styles.key, pressed && k.onPress && styles.keyPressed]}
          >
            <Text style={styles.keyLabel}>{k.label}</Text>
            {k.sub ? <Text style={styles.keySub}>{k.sub}</Text> : null}
          </Pressable>
        ))}
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  phone: { flex: 1, backgroundColor: BG, alignItems: 'center', paddingHorizontal: 16 },
  brand: { color: '#c9d2e0', fontSize: 18, fontWeight: '800', letterSpacing: 4, marginBottom: 10 },
  bezel: { backgroundColor: '#0f1828', borderRadius: 18, padding: 10 },
  lcd: { backgroundColor: LCD, borderRadius: 8, padding: 8, alignItems: 'center' },
  header: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 4 },
  lcdText: { color: INK, fontSize: 16, fontWeight: '700', fontFamily: 'monospace' },
  lcdSmall: { color: INK, fontSize: 12, marginTop: 6, fontFamily: 'monospace' },
  board: { borderWidth: 2, borderColor: INK, position: 'relative', overflow: 'hidden' },
  boardDashed: { borderStyle: 'dashed' },
  pixel: { position: 'absolute', backgroundColor: INK },
  food: { position: 'absolute', backgroundColor: INK, transform: [{ rotate: '45deg' }] },
  overlay: {
    position: 'absolute', left: 0, right: 0, top: 0, bottom: 0,
    alignItems: 'center', justifyContent: 'center', backgroundColor: LCD,
  },
  overBox: { backgroundColor: LCD, borderWidth: 2, borderColor: INK, padding: 12, alignItems: 'center' },
  title: { color: INK, fontSize: 26, fontWeight: '900', letterSpacing: 3, marginBottom: 8, fontFamily: 'monospace' },
  row: { flexDirection: 'row', alignItems: 'center' },
  lcdBtn: { paddingHorizontal: 10, paddingVertical: 6 },
  startBtn: { borderWidth: 2, borderColor: INK, marginTop: 6, paddingHorizontal: 20 },
  keypad: { flexDirection: 'row', flexWrap: 'wrap', width: 300, marginTop: 24, justifyContent: 'space-between' },
  key: {
    width: 90, height: 54, marginBottom: 10, borderRadius: 27, backgroundColor: '#d9dee6',
    alignItems: 'center', justifyContent: 'center',
  },
  keyPressed: { backgroundColor: '#9aa6b8' },
  keyLabel: { fontSize: 20, fontWeight: '700', color: '#1f2f4a' },
  keySub: { fontSize: 11, color: '#4a5a75', marginTop: -2 },
})

export default {
  name: 'snake',
  inject: ['ui'],
  apply(ctx: Context) {
    ctx.ui.screen('home', Snake, { background: BG })
  },
}
