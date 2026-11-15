import { View, Text, Pressable, ScrollView, TextInput, StyleSheet } from 'react-native'
import { useData, useShellState, useNavigation, useSafeAreaInsets } from '@shapeshift/runtime'
import type { Context } from 'cordis'

type Todo = { id: string; text: string; done: boolean; createdAt: string }

const RED = '#b3121f'
const BG = '#f6f4f2'

function TodoList() {
  const [items, setItems] = useData('todo.items', { version: 1, initial: [] as Todo[] })
  const [draft, setDraft] = useShellState('todo.draft', '')
  const nav = useNavigation()
  const insets = useSafeAreaInsets()

  const add = () => {
    const text = draft.trim()
    if (!text) return
    const item: Todo = {
      id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      text,
      done: false,
      createdAt: new Date().toISOString(),
    }
    setItems((prev: Todo[]) => [item, ...prev])
    setDraft('')
  }

  const toggle = (id: string) =>
    setItems((prev: Todo[]) => prev.map(t => (t.id === id ? { ...t, done: !t.done } : t)))
  const remove = (id: string) => setItems((prev: Todo[]) => prev.filter(t => t.id !== id))
  const clearDone = () => setItems((prev: Todo[]) => prev.filter(t => !t.done))

  const open = items.filter(t => !t.done)
  const done = items.filter(t => t.done)

  const renderItem = (t: Todo) => (
    <View key={t.id} style={styles.item}>
      <Pressable style={styles.itemMain} onPress={() => toggle(t.id)}>
        <View style={[styles.check, t.done && styles.checkOn]}>
          {t.done ? <Text style={styles.checkMark}>✓</Text> : null}
        </View>
        <Text style={[styles.itemText, t.done && styles.itemTextDone]}>{t.text}</Text>
      </Pressable>
      <Pressable hitSlop={10} onPress={() => remove(t.id)}>
        <Text style={styles.remove}>✕</Text>
      </Pressable>
    </View>
  )

  return (
    <View style={[styles.screen, { paddingTop: insets.top + 16 }]}>
      <View style={styles.headerRow}>
        <Text style={styles.title}>To-do</Text>
        <Pressable style={styles.snakeBtn} onPress={() => nav.navigate('snake')}>
          <Text style={styles.snakeBtnText}>🐍 Snake</Text>
        </Pressable>
      </View>
      <Text style={styles.subtitle}>
        {open.length === 0 ? 'Nothing left to do' : `${open.length} open`}
      </Text>

      <View style={styles.inputRow}>
        <TextInput
          style={styles.input}
          value={draft}
          onChangeText={setDraft}
          placeholder="Add a task…"
          placeholderTextColor="#999"
          onSubmitEditing={add}
          returnKeyType="done"
        />
        <Pressable style={[styles.addBtn, !draft.trim() && styles.addBtnDisabled]} onPress={add}>
          <Text style={styles.addBtnText}>+</Text>
        </Pressable>
      </View>

      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingBottom: 40 }} keyboardShouldPersistTaps="handled">
        {open.map(renderItem)}
        {done.length > 0 && (
          <View style={styles.doneHeader}>
            <Text style={styles.sectionLabel}>Done ({done.length})</Text>
            <Pressable onPress={clearDone}>
              <Text style={styles.clear}>Clear</Text>
            </Pressable>
          </View>
        )}
        {done.map(renderItem)}
        {items.length === 0 && (
          <Text style={styles.empty}>Your list is empty. Add your first task above.</Text>
        )}
      </ScrollView>
    </View>
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: BG, paddingHorizontal: 20 },
  headerRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  title: { fontSize: 34, fontWeight: '800', color: '#222' },
  subtitle: { fontSize: 15, color: '#777', marginTop: 2, marginBottom: 16 },
  snakeBtn: { backgroundColor: RED, borderRadius: 16, paddingHorizontal: 12, paddingVertical: 6 },
  snakeBtnText: { color: '#fff', fontWeight: '700' },
  inputRow: { flexDirection: 'row', marginBottom: 16 },
  input: {
    flex: 1, backgroundColor: '#fff', borderRadius: 12, paddingHorizontal: 14, paddingVertical: 12,
    fontSize: 16, color: '#222', borderWidth: 1, borderColor: '#e4e0dc',
  },
  addBtn: {
    width: 48, marginLeft: 8, borderRadius: 12, backgroundColor: RED,
    alignItems: 'center', justifyContent: 'center',
  },
  addBtnDisabled: { opacity: 0.4 },
  addBtnText: { color: '#fff', fontSize: 28, fontWeight: '600', marginTop: -2 },
  item: {
    flexDirection: 'row', alignItems: 'center', backgroundColor: '#fff', borderRadius: 12,
    paddingHorizontal: 14, paddingVertical: 14, marginBottom: 8,
  },
  itemMain: { flex: 1, flexDirection: 'row', alignItems: 'center' },
  check: {
    width: 24, height: 24, borderRadius: 12, borderWidth: 2, borderColor: RED,
    alignItems: 'center', justifyContent: 'center', marginRight: 12,
  },
  checkOn: { backgroundColor: RED },
  checkMark: { color: '#fff', fontSize: 14, fontWeight: '800' },
  itemText: { flex: 1, fontSize: 16, color: '#222' },
  itemTextDone: { color: '#aaa', textDecorationLine: 'line-through' },
  remove: { fontSize: 16, color: '#bbb', paddingLeft: 12 },
  doneHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 16, marginBottom: 8 },
  sectionLabel: { fontSize: 13, fontWeight: '700', color: '#888', textTransform: 'uppercase' },
  clear: { fontSize: 14, color: RED, fontWeight: '600' },
  empty: { textAlign: 'center', color: '#999', marginTop: 40, fontSize: 15 },
})

export default {
  name: 'todo',
  inject: ['ui'],
  apply(ctx: Context) {
    ctx.ui.screen('home', TodoList, { background: BG })
  },
}
