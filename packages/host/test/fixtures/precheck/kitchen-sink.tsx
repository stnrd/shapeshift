// Must pass: many real RN components and APIs, written the way an agent would.
import { useEffect, useRef, useState } from 'react'
import {
  ActivityIndicator, Alert, Animated, FlatList, Image, KeyboardAvoidingView, Modal, Platform, Pressable,
  RefreshControl, ScrollView, SectionList, StyleSheet, Switch, Text, TextInput, TouchableOpacity, View,
  useColorScheme, useWindowDimensions,
} from 'react-native'
import { useShellState } from '@shapeshift/runtime'
import type { Context } from 'cordis'

type Workout = { id: string, name: string, reps: number }

function Home() {
  const [items, setItems] = useShellState<Workout[]>('sink.items', [{ id: '1', name: 'Pushups', reps: 20 }])
  const [name, setName] = useState('')
  const [dark, setDark] = useState(false)
  const [open, setOpen] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const fade = useRef(new Animated.Value(0)).current
  const { width } = useWindowDimensions()
  const scheme = useColorScheme()
  useEffect(() => { Animated.timing(fade, { toValue: 1, duration: 300, useNativeDriver: true }).start() }, [fade])

  const add = () => {
    if (!name.trim()) { Alert.alert('Name required'); return }
    setItems((xs) => [...xs, { id: String(xs.length + 1), name: name.trim(), reps: 10 }])
    setName('')
  }

  return (
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.flex}>
      <ScrollView refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => setRefreshing(false)} />}>
        <Animated.View style={{ opacity: fade }}>
          <Text style={styles.title}>Workouts ({scheme}, {Math.round(width)}px)</Text>
        </Animated.View>
        <Image source={{ uri: 'https://example.com/a.png' }} style={{ width: 40, height: 40 }} />
        <View style={styles.row}>
          <TextInput value={name} onChangeText={setName} placeholder="Exercise" style={styles.input} onSubmitEditing={add} />
          <TouchableOpacity onPress={add}><Text>Add</Text></TouchableOpacity>
        </View>
        <View style={styles.row}><Text>Dark</Text><Switch value={dark} onValueChange={setDark} /></View>
        <ActivityIndicator animating={refreshing} />
        <Pressable onPress={() => setOpen(true)} onLongPress={() => setItems([])}><Text>Details</Text></Pressable>
        <SectionList
          scrollEnabled={false}
          sections={[{ title: 'Today', data: items }]}
          keyExtractor={(w) => 'sec' + w.id}
          renderSectionHeader={({ section }) => <Text>{section.title}</Text>}
          renderItem={({ item }) => <Text>{item.name}</Text>}
        />
      </ScrollView>
      <FlatList
        data={items}
        keyExtractor={(w) => w.id}
        renderItem={({ item }) => (
          <Pressable onPress={() => setItems((xs) => xs.map((x) => (x.id === item.id ? { ...x, reps: x.reps + 1 } : x)))}>
            <Text>{item.name}: {item.reps}</Text>
          </Pressable>
        )}
        onEndReached={() => {}}
        ListEmptyComponent={<Text>No workouts yet</Text>}
      />
      <Modal visible={open} animationType="slide" onRequestClose={() => setOpen(false)}>
        <Text>Total reps: {items.reduce((n, x) => n + x.reps, 0)}</Text>
        <Pressable onPress={() => setOpen(false)}><Text>Close</Text></Pressable>
      </Modal>
    </KeyboardAvoidingView>
  )
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  title: { fontSize: 24, fontWeight: '700' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  input: { flex: 1, borderWidth: StyleSheet.hairlineWidth, padding: 8 },
})

export default { name: 'kitchen-sink', inject: ['ui'], apply(ctx: Context) { ctx.ui.screen('home', Home) } }
