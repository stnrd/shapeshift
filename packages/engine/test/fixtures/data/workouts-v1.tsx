// Data version 1: a workout is { name, reps }.
import { Pressable, Text, View } from 'react-native'
import { useData } from '@shapeshift/runtime'
import type { Context } from 'cordis'

type Workout = { name: string, reps: number }

function Home() {
  const [list, setList] = useData<Workout[]>('workouts.list', { version: 1, initial: [] })
  return (
    <View>
      <Text testID="title">v1: {list.length} workouts, {list.reduce((n, w) => n + w.reps, 0)} reps</Text>
      <Pressable testID="add" onPress={() => setList((l) => [...l, { name: 'Pushups', reps: 20 }])}><Text>Add</Text></Pressable>
    </View>
  )
}
export default { name: 'workouts', inject: ['ui'], apply(ctx: Context) { ctx.ui.screen('home', Home) } }
