// Fails at render: the shell state starts as undefined (typed as any, so the type check can't see it).
import { Text, View } from 'react-native'
import { useShellState } from '@shapeshift/runtime'
import type { Context } from 'cordis'
function Home() {
  const [data] = useShellState<any>('crash.data', undefined)
  return <View><Text>{data.items.length} items</Text></View>
}
export default { name: 'render-crash', inject: ['ui'], apply(ctx: Context) { ctx.ui.screen('home', Home) } }
