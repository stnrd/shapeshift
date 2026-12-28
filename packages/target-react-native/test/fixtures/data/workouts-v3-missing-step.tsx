// Raises the version to 3 but forgets migrate[3].
import { Text } from 'react-native'
import { useData } from '@shapeshift/runtime'
import type { Context } from 'cordis'
function Home() {
  const [list] = useData<any[]>('workouts.list', { version: 3, initial: [], migrate: { 2: (x: any) => x } })
  return <Text testID="title">{list.length}</Text>
}
export default { name: 'workouts', inject: ['ui'], apply(ctx: Context) { ctx.ui.screen('home', Home) } }
