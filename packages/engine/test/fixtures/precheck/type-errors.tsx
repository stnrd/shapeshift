// Caught by the type check only (renders without crashing).
import { View, Text, Pressable } from 'react-native'
import type { Context } from 'cordis'
type Item = { id: string, reps: number }
const items: Item[] = [{ id: '1', reps: 5 }]
function Home() {
  return (
    <View style={{ padding: 16, fontWeight: '700' }}>
      <Text numberOfLines="2">{items[0].rep ?? 0}</Text>
      <Pressable onPress={() => {}} disabled="no"><Text>Ok</Text></Pressable>
    </View>
  )
}
export default { name: 'type-errors', inject: ['ui'], apply(ctx: Context) { ctx.ui.screnn('home', Home) } }
