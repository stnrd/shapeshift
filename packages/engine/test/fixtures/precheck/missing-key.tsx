// Works, but React warns: list items without a key (bugs when the list changes).
import { Text, View } from 'react-native'
import type { Context } from 'cordis'
const days = ['Mon', 'Tue', 'Wed']
function Home() {
  return <View>{days.map((d) => <Text>{d}</Text>)}</View>
}
export default { name: 'missing-key', inject: ['ui'], apply(ctx: Context) { ctx.ui.screen('home', Home) } }
