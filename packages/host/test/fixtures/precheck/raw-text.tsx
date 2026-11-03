// Fails on Fabric only: a string directly inside a View (React DOM and the type check allow it).
import { Text, View } from 'react-native'
import type { Context } from 'cordis'
function Home() {
  const total = 3
  return <View><Text>Total</Text>{total > 0 && <View>{total} sets</View>}</View>
}
export default { name: 'raw-text', inject: ['ui'], apply(ctx: Context) { ctx.ui.screen('home', Home) } }
