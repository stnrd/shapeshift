// The migration assumes a field that version 1 data doesn't have, so it throws.
import { Text } from 'react-native'
import { useData } from '@shapeshift/runtime'
import type { Context } from 'cordis'
function Home() {
  const [list] = useData<any[]>('workouts.list', { version: 2, initial: [], migrate: { 2: (v1: any[]) => v1.map((w) => ({ name: w.name, sets: w.details.sets })) } })
  return <Text testID="title">{list.length}</Text>
}
export default { name: 'workouts', inject: ['ui'], apply(ctx: Context) { ctx.ui.screen('home', Home) } }
