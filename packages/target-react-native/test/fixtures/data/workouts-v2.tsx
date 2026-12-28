// Data version 2: a workout is { name, sets: number[] }. migrate[2] converts version 1 data.
import { Pressable, Text, View } from 'react-native'
import { useData } from '@shapeshift/runtime'
import type { Context } from 'cordis'

type Workout = { name: string, sets: number[] }

function Home() {
  const [list, setList] = useData<Workout[]>('workouts.list', {
    version: 2,
    initial: [],
    migrate: { 2: (v1: { name: string, reps: number }[]) => v1.map((w) => ({ name: w.name, sets: [w.reps] })) },
  })
  return (
    <View>
      <Text testID="title">v2: {list.length} workouts, {list.reduce((n, w) => n + w.sets.length, 0)} sets</Text>
      <Pressable testID="add" onPress={() => setList((l) => [...l, { name: 'Squats', sets: [10, 10, 10] }])}><Text>Add</Text></Pressable>
    </View>
  )
}
export default { name: 'workouts', inject: ['ui'], apply(ctx: Context) { ctx.ui.screen('home', Home) } }
