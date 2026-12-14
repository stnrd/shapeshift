import { useEffect, useRef, useState, type ComponentType } from 'react'
import { View, Text, Pressable, ScrollView, Image, StyleSheet, Platform, ActivityIndicator } from 'react-native'
import { useData, useShellState, useSafeAreaInsets } from '@shapeshift/runtime'
import { Camera, useCameraDevice, useCameraPermission } from 'react-native-vision-camera'
import { useBarcodeScannerOutput, type Barcode, type TargetBarcodeFormat } from 'react-native-vision-camera-barcode-scanner'
import type { Context } from 'cordis'

const BG = '#E9EEE6'
const INK = '#17251D'
const MUTED = '#5E6E64'
const RULE = '#17251D'
const MONO = Platform.select({ ios: 'Menlo', default: 'monospace' })

const FORMATS: TargetBarcodeFormat[] = ['ean-13', 'ean-8', 'upc-a', 'upc-e']

const GRADES = ['a', 'b', 'c', 'd', 'e'] as const
const GRADE_COLORS: Record<string, string> = {
  a: '#038141',
  b: '#85BB2F',
  c: '#FECB02',
  d: '#EE8100',
  e: '#E63E11',
}

type Product = {
  code: string
  name: string
  brand: string
  quantity: string
  image?: string
  grade?: string
  nutriments: Record<string, number | string | undefined>
}

type HistoryItem = { code: string; name: string; brand: string; grade?: string; scannedAt: string }

type Lookup =
  | { state: 'loading'; code: string }
  | { state: 'found'; code: string; product: Product }
  | { state: 'missing'; code: string }
  | { state: 'error'; code: string; message: string }

const cache: Record<string, Product> = {}

async function fetchProduct(code: string): Promise<Product | null> {
  if (cache[code]) return cache[code]
  const fields = 'product_name,brands,quantity,nutriscore_grade,nutriments,image_front_small_url'
  const res = await fetch(`https://world.openfoodfacts.org/api/v2/product/${encodeURIComponent(code)}.json?fields=${fields}`, {
    headers: { 'User-Agent': 'ShapeshiftFoodScanner/1.0', Accept: 'application/json' },
  })
  if (res.status === 404) return null
  if (!res.ok) throw new Error(`The food database answered with error ${res.status}.`)
  const json = await res.json()
  if (json.status !== 1 || !json.product) return null
  const p = json.product
  const grade = typeof p.nutriscore_grade === 'string' && GRADES.includes(p.nutriscore_grade) ? p.nutriscore_grade : undefined
  const product: Product = {
    code,
    name: p.product_name || 'Unnamed product',
    brand: (p.brands || '').split(',')[0].trim(),
    quantity: p.quantity || '',
    image: p.image_front_small_url,
    grade,
    nutriments: p.nutriments || {},
  }
  cache[code] = product
  return product
}

const num = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 })
const whole = new Intl.NumberFormat(undefined, { maximumFractionDigits: 0 })

function val(n: Product['nutriments'], key: string): number | undefined {
  const v = n[`${key}_100g`]
  const x = typeof v === 'string' ? parseFloat(v) : v
  return typeof x === 'number' && isFinite(x) ? x : undefined
}

// ───────────────────────── Scanner ─────────────────────────

function Scanner({ active, onCode }: { active: boolean; onCode: (code: string) => void }) {
  const { hasPermission, canRequestPermission, requestPermission } = useCameraPermission()
  const device = useCameraDevice('back')
  const last = useRef<string | undefined>(undefined)
  useEffect(() => {
    if (!hasPermission && canRequestPermission) requestPermission()
  }, [hasPermission, canRequestPermission])
  useEffect(() => {
    if (active) last.current = undefined
  }, [active])

  const scanner = useBarcodeScannerOutput({
    barcodeFormats: FORMATS,
    onBarcodeScanned: (codes: Barcode[]) => {
      const value = codes[0]?.rawValue
      if (!value || value === last.current) return
      last.current = value
      onCode(value)
    },
    onError: (e) => console.warn(e),
  })

  if (!hasPermission) {
    return (
      <View style={styles.camFallback}>
        <Text style={styles.camFallbackText}>
          {canRequestPermission ? 'Allow camera access to scan barcodes.' : 'Camera access is off. Turn it on in Settings to scan barcodes.'}
        </Text>
        {canRequestPermission && (
          <Pressable onPress={() => requestPermission()} style={styles.camFallbackBtn}>
            <Text style={styles.camFallbackBtnText}>Allow camera</Text>
          </Pressable>
        )}
      </View>
    )
  }
  if (!device) {
    return (
      <View style={styles.camFallback}>
        <Text style={styles.camFallbackText}>Starting the camera…</Text>
      </View>
    )
  }
  return (
    <View style={StyleSheet.absoluteFill}>
      <Camera style={StyleSheet.absoluteFill} isActive={active} device={device} outputs={[scanner]} />
      <View pointerEvents="none" style={styles.reticleWrap}>
        <View style={styles.reticle}>
          <View style={[styles.corner, styles.tl]} />
          <View style={[styles.corner, styles.tr]} />
          <View style={[styles.corner, styles.bl]} />
          <View style={[styles.corner, styles.br]} />
          <View style={styles.laser} />
        </View>
        <Text style={styles.reticleHint}>Point at the barcode on the pack</Text>
      </View>
    </View>
  )
}

// ───────────────────────── Nutri-Score ─────────────────────────

function NutriScore({ grade }: { grade?: string }) {
  return (
    <View>
      <Text style={styles.eyebrow}>NUTRI-SCORE</Text>
      <View style={styles.nsRow}>
        {GRADES.map((g) => {
          const on = g === grade
          return (
            <View
              key={g}
              style={[
                styles.nsCell,
                { backgroundColor: GRADE_COLORS[g], opacity: grade ? (on ? 1 : 0.28) : 0.18 },
                on && styles.nsCellOn,
              ]}
            >
              <Text style={[styles.nsLetter, on && styles.nsLetterOn, g === 'c' && on && { color: INK }]}>{g.toUpperCase()}</Text>
            </View>
          )
        })}
      </View>
      {!grade && <Text style={styles.nsNone}>No Nutri-Score for this product yet.</Text>}
    </View>
  )
}

// ───────────────────────── Nutrition table ─────────────────────────

const ROWS: { key: string; label: string; unit: string; sub?: boolean }[] = [
  { key: 'fat', label: 'Fat', unit: 'g' },
  { key: 'saturated-fat', label: 'of which saturates', unit: 'g', sub: true },
  { key: 'carbohydrates', label: 'Carbohydrate', unit: 'g' },
  { key: 'sugars', label: 'of which sugars', unit: 'g', sub: true },
  { key: 'fiber', label: 'Fibre', unit: 'g' },
  { key: 'proteins', label: 'Protein', unit: 'g' },
  { key: 'salt', label: 'Salt', unit: 'g' },
]

function NutritionTable({ n }: { n: Product['nutriments'] }) {
  const kcal = val(n, 'energy-kcal')
  const kj = val(n, 'energy-kj') ?? val(n, 'energy')
  return (
    <View style={styles.table}>
      <View style={styles.tableHead}>
        <Text style={styles.tableTitle}>Nutrition</Text>
        <Text style={styles.tablePer}>per 100 g</Text>
      </View>
      <View style={styles.energyRow}>
        <Text style={styles.energyLabel}>Energy</Text>
        <View style={{ alignItems: 'flex-end' }}>
          <Text style={styles.energyKcal}>{kcal !== undefined ? `${whole.format(kcal)} kcal` : '—'}</Text>
          {kj !== undefined && <Text style={styles.energyKj}>{whole.format(kj)} kJ</Text>}
        </View>
      </View>
      {ROWS.map((r, i) => {
        const v = val(n, r.key)
        return (
          <View key={r.key} style={[styles.row, i === ROWS.length - 1 && { borderBottomWidth: 0 }]}>
            <Text style={[styles.rowLabel, r.sub && styles.rowLabelSub]}>{r.label}</Text>
            <Text style={[styles.rowVal, r.sub && styles.rowValSub]}>{v !== undefined ? `${num.format(v)} ${r.unit}` : '—'}</Text>
          </View>
        )
      })}
    </View>
  )
}

// ───────────────────────── Library icon ─────────────────────────

type LibraryApp = { title: string; screen: string; category: string; Icon: ComponentType<{ size: number }> }

const BARS = [3, 1, 2, 1, 3, 2, 1, 1, 3, 1, 2]

function AppIcon({ size }: { size: number }) {
  const u = size / 64
  return (
    <View style={{ width: size, height: size, borderRadius: size * 0.24, backgroundColor: GRADE_COLORS.a, alignItems: 'center', justifyContent: 'center' }}>
      <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 2 * u, height: 26 * u }}>
        {BARS.map((w, i) => (
          <View key={i} style={{ width: w * 1.6 * u, height: 26 * u, backgroundColor: '#FFFFFF', borderRadius: 0.5 * u }} />
        ))}
      </View>
      <View style={{ flexDirection: 'row', gap: 2 * u, marginTop: 5 * u }}>
        {GRADES.map((g) => (
          <View key={g} style={{ width: 6 * u, height: 6 * u, borderRadius: 3 * u, backgroundColor: GRADE_COLORS[g], borderWidth: 1 * u, borderColor: '#FFFFFF' }} />
        ))}
      </View>
    </View>
  )
}

// ───────────────────────── Screen ─────────────────────────

function Home() {
  const insets = useSafeAreaInsets()
  const [history, setHistory] = useData('food-scanner.history', { version: 1, initial: [] as HistoryItem[] })
  const [code, setCode] = useShellState('food-scanner.code', null as string | null)
  const [lookup, setLookup] = useState<Lookup | null>(null)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    if (!code) {
      setLookup(null)
      return
    }
    let alive = true
    setLookup({ state: 'loading', code })
    fetchProduct(code)
      .then((product) => {
        if (!alive) return
        if (!product) {
          setLookup({ state: 'missing', code })
          return
        }
        setLookup({ state: 'found', code, product })
        setHistory((h: HistoryItem[]) => {
          const item: HistoryItem = { code, name: product.name, brand: product.brand, grade: product.grade, scannedAt: new Date().toISOString() }
          return [item, ...h.filter((x) => x.code !== code)].slice(0, 30)
        })
      })
      .catch((e) => {
        if (!alive) return
        setLookup({ state: 'error', code, message: e?.message?.includes('error') ? e.message : 'No connection to the food database. Check your internet and try again.' })
      })
    return () => {
      alive = false
    }
  }, [code, attempt])

  const scanning = !code

  return (
    <View style={[styles.root, { paddingTop: insets.top + 16 }]}>

      {scanning ? (
        <ScrollView contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}>
          <View style={styles.viewfinder}>
            <Scanner active={scanning} onCode={setCode} />
          </View>
          {history.length > 0 && (
            <View style={styles.history}>
              <Text style={styles.eyebrow}>RECENT SCANS</Text>
              {history.map((h: HistoryItem) => (
                <Pressable key={h.code} onPress={() => setCode(h.code)} style={({ pressed }) => [styles.histRow, pressed && { opacity: 0.6 }]}>
                  <View style={[styles.histBadge, { backgroundColor: h.grade ? GRADE_COLORS[h.grade] : '#C9D1C6' }]}>
                    <Text style={[styles.histBadgeText, h.grade === 'c' && { color: INK }]}>{h.grade ? h.grade.toUpperCase() : '?'}</Text>
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.histName} numberOfLines={1}>{h.name}</Text>
                    <Text style={styles.histMeta} numberOfLines={1}>
                      {[h.brand, new Date(h.scannedAt).toLocaleDateString()].filter(Boolean).join(' · ')}
                    </Text>
                  </View>
                </Pressable>
              ))}
            </View>
          )}
        </ScrollView>
      ) : (
        <ScrollView contentContainerStyle={[styles.result, { paddingBottom: insets.bottom + 110 }]}>
          {lookup?.state === 'loading' && (
            <View style={styles.status}>
              <ActivityIndicator color={INK} />
              <Text style={styles.statusText}>Looking up {lookup.code}…</Text>
            </View>
          )}
          {lookup?.state === 'missing' && (
            <View style={styles.status}>
              <Text style={styles.statusTitle}>Not in Open Food Facts</Text>
              <Text style={styles.statusText}>Barcode {lookup.code} isn't in the database yet. Try another product.</Text>
            </View>
          )}
          {lookup?.state === 'error' && (
            <View style={styles.status}>
              <Text style={styles.statusTitle}>Lookup failed</Text>
              <Text style={styles.statusText}>{lookup.message}</Text>
              <Pressable
                onPress={() => setAttempt((a) => a + 1)}
                style={styles.retry}
              >
                <Text style={styles.retryText}>Try again</Text>
              </Pressable>
            </View>
          )}
          {lookup?.state === 'found' && (
            <>
              <View style={styles.productHead}>
                {lookup.product.image ? (
                  <Image source={{ uri: lookup.product.image }} style={styles.productImg} resizeMode="contain" />
                ) : null}
                <View style={{ flex: 1 }}>
                  {!!lookup.product.brand && <Text style={styles.brand}>{lookup.product.brand.toUpperCase()}</Text>}
                  <Text style={styles.productName}>{lookup.product.name}</Text>
                  <Text style={styles.code}>
                    {[lookup.product.quantity, lookup.product.code].filter(Boolean).join('  ·  ')}
                  </Text>
                </View>
              </View>
              <NutriScore grade={lookup.product.grade} />
              <NutritionTable n={lookup.product.nutriments} />
              <Text style={styles.source}>Data from Open Food Facts, a database anyone can add to.</Text>
            </>
          )}
        </ScrollView>
      )}

      {!scanning && (
        <View style={[styles.bottomBar, { paddingBottom: insets.bottom + 16 }]}>
          <Pressable onPress={() => setCode(null)} style={({ pressed }) => [styles.scanBtn, pressed && { transform: [{ scale: 0.98 }] }]}>
            <Text style={styles.scanBtnText}>Scan another product</Text>
          </Pressable>
        </View>
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: BG },

  viewfinder: { marginHorizontal: 16, height: 340, borderRadius: 28, overflow: 'hidden', backgroundColor: '#0E1612' },
  camFallback: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 28 },
  camFallbackText: { color: '#E9EEE6', fontSize: 16, textAlign: 'center', lineHeight: 22 },
  camFallbackBtn: { marginTop: 16, backgroundColor: '#E9EEE6', paddingHorizontal: 20, paddingVertical: 12, borderRadius: 999 },
  camFallbackBtnText: { color: INK, fontWeight: '700' },
  reticleWrap: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, alignItems: 'center', justifyContent: 'center' },
  reticle: { width: '78%', height: 130, justifyContent: 'center' },
  corner: { position: 'absolute', width: 26, height: 26, borderColor: '#FFFFFF' },
  tl: { top: 0, left: 0, borderTopWidth: 3, borderLeftWidth: 3, borderTopLeftRadius: 10 },
  tr: { top: 0, right: 0, borderTopWidth: 3, borderRightWidth: 3, borderTopRightRadius: 10 },
  bl: { bottom: 0, left: 0, borderBottomWidth: 3, borderLeftWidth: 3, borderBottomLeftRadius: 10 },
  br: { bottom: 0, right: 0, borderBottomWidth: 3, borderRightWidth: 3, borderBottomRightRadius: 10 },
  laser: { height: 2, marginHorizontal: 14, backgroundColor: GRADE_COLORS.e, opacity: 0.9 },
  reticleHint: { marginTop: 18, color: '#FFFFFF', fontFamily: MONO, fontSize: 12, letterSpacing: 0.3, textShadowColor: 'rgba(0,0,0,0.6)', textShadowRadius: 4 },

  history: { paddingHorizontal: 20, paddingTop: 26 },
  eyebrow: { fontFamily: MONO, fontSize: 11, letterSpacing: 2, color: MUTED, marginBottom: 10 },
  histRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 11, gap: 14, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: '#B9C3B6' },
  histBadge: { width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center' },
  histBadgeText: { color: '#FFFFFF', fontWeight: '900', fontSize: 16 },
  histName: { fontSize: 16, fontWeight: '600', color: INK },
  histMeta: { fontSize: 13, color: MUTED, marginTop: 2 },

  result: { paddingHorizontal: 20, gap: 26 },
  status: { paddingTop: 60, alignItems: 'center', gap: 10 },
  statusTitle: { fontSize: 22, fontWeight: '800', color: INK },
  statusText: { fontSize: 15, color: MUTED, textAlign: 'center', lineHeight: 21 },
  retry: { marginTop: 8, borderWidth: 2, borderColor: INK, borderRadius: 999, paddingHorizontal: 18, paddingVertical: 10 },
  retryText: { fontWeight: '700', color: INK },

  productHead: { flexDirection: 'row', gap: 16, alignItems: 'center' },
  productImg: { width: 84, height: 104, borderRadius: 14, backgroundColor: '#FFFFFF' },
  brand: { fontFamily: MONO, fontSize: 11, letterSpacing: 1.5, color: MUTED, marginBottom: 4 },
  productName: { fontSize: 26, lineHeight: 29, fontWeight: '900', color: INK, letterSpacing: -0.6 },
  code: { fontFamily: MONO, fontSize: 12, color: MUTED, marginTop: 8 },

  nsRow: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  nsCell: { flex: 1, height: 58, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  nsCellOn: { flex: 1.6, height: 84, borderRadius: 18, borderWidth: 3, borderColor: '#FFFFFF', shadowColor: '#000', shadowOpacity: 0.18, shadowRadius: 10, shadowOffset: { width: 0, height: 4 }, elevation: 4 },
  nsLetter: { color: '#FFFFFF', fontSize: 24, fontWeight: '900' },
  nsLetterOn: { fontSize: 46, letterSpacing: -1 },
  nsNone: { marginTop: 10, fontSize: 14, color: MUTED },

  table: { borderWidth: 2, borderColor: RULE, borderRadius: 18, paddingHorizontal: 16, backgroundColor: '#F6F8F3' },
  tableHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', paddingTop: 14, paddingBottom: 10, borderBottomWidth: 6, borderBottomColor: RULE },
  tableTitle: { fontSize: 22, fontWeight: '900', color: INK, letterSpacing: -0.4 },
  tablePer: { fontFamily: MONO, fontSize: 12, color: MUTED },
  energyRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 12, borderBottomWidth: 3, borderBottomColor: RULE },
  energyLabel: { fontSize: 17, fontWeight: '800', color: INK },
  energyKcal: { fontFamily: MONO, fontSize: 20, fontWeight: '700', color: INK },
  energyKj: { fontFamily: MONO, fontSize: 12, color: MUTED, marginTop: 2 },
  row: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: '#9AA79A' },
  rowLabel: { fontSize: 15, fontWeight: '700', color: INK },
  rowLabelSub: { fontWeight: '400', paddingLeft: 14, color: MUTED },
  rowVal: { fontFamily: MONO, fontSize: 15, color: INK },
  rowValSub: { color: MUTED },
  source: { fontSize: 12, color: MUTED, textAlign: 'center' },

  bottomBar: { position: 'absolute', left: 0, right: 0, bottom: 0, paddingHorizontal: 20, paddingTop: 12, backgroundColor: BG },
  scanBtn: { backgroundColor: INK, borderRadius: 999, paddingVertical: 17, alignItems: 'center' },
  scanBtnText: { color: BG, fontSize: 16, fontWeight: '800', letterSpacing: 0.2 },
})

export default {
  name: 'food-scanner',
  inject: ['ui'],
  apply(ctx: Context) {
    ctx.ui.screen('food-scanner', Home, { title: 'Food scanner', background: BG })
    const apps = ctx.ui.store<Record<string, LibraryApp>>('library.apps', {})
    // Put this app in the library. Updates replace the entry; it is never removed, so swapping
    // in a new version can't make the app disappear.
    const entry: LibraryApp = { title: 'Food scanner', screen: 'food-scanner', category: 'Food & Drink', Icon: AppIcon }
    apps.set((a) => ({ ...a, 'food-scanner': entry }))
  },
}
