// Renders fine; crashes when the user presses the button.
import { Pressable, Text, View } from 'react-native'
import { useShellState } from '@shapeshift/runtime'
import type { Context } from 'cordis'
function Home() {
  const [saved, setSaved] = useShellState('h.saved', '')
  return (
    <View>
      <Text>Saved: {saved}</Text>
      <Pressable onPress={() => setSaved(JSON.parse(saved).name)}><Text>Load</Text></Pressable>
    </View>
  )
}
export default { name: 'handler-throws', inject: ['ui'], apply(ctx: Context) { ctx.ui.screen('home', Home) } }
