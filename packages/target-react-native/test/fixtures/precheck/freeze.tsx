// Renders fine; pressing the button never returns (the loop condition never changes).
import { Pressable, Text } from 'react-native'
import type { Context } from 'cordis'
function Home() {
  const onPress = () => { let i = 0; while (i < 10) { if (i > 5) continue; i++ } }
  return <Pressable onPress={onPress}><Text>Count</Text></Pressable>
}
export default { name: 'freeze', inject: ['ui'], apply(ctx: Context) { ctx.ui.screen('home', Home) } }
