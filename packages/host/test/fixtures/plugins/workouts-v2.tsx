import { useState } from 'react'
import { View, Text, Pressable } from 'react-native'
import { useShellState } from '@shapeshift/runtime'
import { reps } from 'tiny-format'
import type { Context } from 'cordis'

function Workouts() {
  const [local, setLocal] = useState(0)            // plugin-local state: lost on swap
  const [count, setCount] = useShellState('workouts.count', 0) // shell-owned: survives swap
  return (
    <View testID="workouts">
      <Text testID="title">Workouts v2</Text>
      <Text testID="count">{reps(count)}</Text>
      <Text testID="local">{String(local)}</Text>
      <Pressable testID="add" onPress={() => { setCount((c: number) => c + 1); setLocal((l) => l + 1) }} />
    </View>
  )
}

export default {
  name: 'workouts',
  inject: ['ui'],
  apply(ctx: Context) {
    ctx.ui.screen('home', Workouts)
  },
}
