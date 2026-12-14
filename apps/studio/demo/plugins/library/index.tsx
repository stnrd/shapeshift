import { useMemo, type ComponentType } from 'react'
import { View, Text, Pressable, ScrollView, TextInput, StyleSheet, useWindowDimensions } from 'react-native'
import { useShellState, useNavigation, useSafeAreaInsets } from '@shapeshift/runtime'
import type { Context } from 'cordis'

// Apps put themselves in the library from their own plugin:
//   ctx.ui.store('library.apps', {}).set(a => ({ ...a, [id]: { title, screen, category, Icon } }))

type LibraryApp = { title: string; screen: string; category: string; Icon: ComponentType<{ size: number }> }

const BG = '#D5DEE6'
const INK = '#16202A'
const MUTED = '#5B6977'
const CARD = 'rgba(255,255,255,0.62)'

function Library() {
  const insets = useSafeAreaInsets()
  const nav = useNavigation()
  const { width } = useWindowDimensions()
  const [apps] = useShellState<Record<string, LibraryApp>>('library.apps', {})
  const [query, setQuery] = useShellState('library.query', '')

  const list = useMemo(() => Object.entries(apps).map(([id, a]) => ({ id, ...a })).sort((a, b) => a.title.localeCompare(b.title)), [apps])
  const groups = useMemo(() => {
    const m = new Map<string, typeof list>()
    for (const a of list) m.set(a.category, [...(m.get(a.category) ?? []), a])
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0]))
  }, [list])

  const gap = 18
  const pad = 20
  const card = Math.floor((width - pad * 2 - gap) / 2)
  const icon = Math.floor((card - 16 * 2 - 14) / 2)

  const q = query.trim().toLowerCase()
  const found = q ? list.filter((a) => a.title.toLowerCase().includes(q) || a.category.toLowerCase().includes(q)) : []

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: BG }}
      contentContainerStyle={{ paddingTop: insets.top + 18, paddingBottom: insets.bottom + 32, paddingHorizontal: pad }}
      keyboardShouldPersistTaps="handled"
    >
      <Text style={styles.title}>Library</Text>
      <View style={styles.search}>
        <View style={styles.lens}>
          <View style={styles.lensRing} />
          <View style={styles.lensHandle} />
        </View>
        <TextInput
          value={query}
          onChangeText={setQuery}
          placeholder="Search apps"
          placeholderTextColor={MUTED}
          style={styles.searchInput}
          autoCorrect={false}
          clearButtonMode="while-editing"
        />
      </View>

      {q ? (
        <View style={styles.results}>
          {found.length === 0 && <Text style={styles.empty}>No app called “{query.trim()}”.</Text>}
          {found.map((a) => (
            <Pressable key={a.id} onPress={() => nav.navigate(a.screen)} style={({ pressed }) => [styles.resultRow, pressed && { opacity: 0.6 }]}>
              <a.Icon size={44} />
              <View style={{ flex: 1 }}>
                <Text style={styles.resultTitle}>{a.title}</Text>
                <Text style={styles.resultCat}>{a.category}</Text>
              </View>
            </Pressable>
          ))}
        </View>
      ) : groups.length === 0 ? (
        <Text style={styles.empty}>No apps yet.</Text>
      ) : (
        <View style={[styles.grid, { gap }]}>
          {groups.map(([category, items]) => (
            <View key={category} style={{ width: card }}>
              <View style={[styles.card, { width: card, height: card }]}>
                {items.slice(0, 4).map((a) => (
                  <Pressable
                    key={a.id}
                    onPress={() => nav.navigate(a.screen)}
                    accessibilityLabel={a.title}
                    style={({ pressed }) => [{ width: icon, alignItems: 'center' }, pressed && { transform: [{ scale: 0.92 }] }]}
                  >
                    <a.Icon size={icon} />
                    {items.length === 1 && <Text style={styles.soloName} numberOfLines={1}>{a.title}</Text>}
                  </Pressable>
                ))}
              </View>
              <Text style={styles.category} numberOfLines={1}>{category}</Text>
            </View>
          ))}
        </View>
      )}
    </ScrollView>
  )
}

const styles = StyleSheet.create({
  title: { fontSize: 40, fontWeight: '800', color: INK, letterSpacing: -1.4, marginBottom: 14 },
  search: { flexDirection: 'row', alignItems: 'center', backgroundColor: 'rgba(255,255,255,0.55)', borderRadius: 14, paddingHorizontal: 12, height: 44, marginBottom: 26 },
  lens: { width: 18, height: 18, marginRight: 8 },
  lensRing: { width: 13, height: 13, borderRadius: 7, borderWidth: 2, borderColor: MUTED },
  lensHandle: { position: 'absolute', width: 6, height: 2, backgroundColor: MUTED, right: 0, bottom: 2, transform: [{ rotate: '45deg' }] },
  searchInput: { flex: 1, fontSize: 17, color: INK, paddingVertical: 0 },

  grid: { flexDirection: 'row', flexWrap: 'wrap' },
  card: { backgroundColor: CARD, borderRadius: 26, padding: 16, flexDirection: 'row', flexWrap: 'wrap', gap: 14, alignContent: 'flex-start' },
  soloName: { fontSize: 11, fontWeight: '600', color: INK, marginTop: 6 },
  category: { fontSize: 13, fontWeight: '600', color: INK, textAlign: 'center', marginTop: 8 },

  results: { gap: 4 },
  resultRow: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 8 },
  resultTitle: { fontSize: 17, fontWeight: '600', color: INK },
  resultCat: { fontSize: 13, color: MUTED, marginTop: 2 },
  empty: { fontSize: 15, color: MUTED, textAlign: 'center', marginTop: 40 },
})

export default {
  name: 'library',
  inject: ['ui'],
  apply(ctx: Context) {
    ctx.ui.screen('home', Library, { background: BG })
  },
}
