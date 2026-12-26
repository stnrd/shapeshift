// Freezes the app: state is set on every render.
import { useState } from 'react'
import { Text } from 'react-native'
import type { Context } from 'cordis'
function Home() {
  const [n, setN] = useState(0)
  setN(n + 1)
  return <Text>{n}</Text>
}
export default { name: 'update-loop', inject: ['ui'], apply(ctx: Context) { ctx.ui.screen('home', Home) } }
