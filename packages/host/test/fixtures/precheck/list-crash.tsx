// FlatList renders the rows lazily; the second row has no `stats`, so rendering it crashes.
import { FlatList, Text } from 'react-native'
import type { Context } from 'cordis'
const rows: any[] = [{ id: 'a', stats: { reps: 1 } }, { id: 'b' }]
function Home() {
  return <FlatList data={rows} keyExtractor={(r) => r.id} renderItem={({ item }) => <Text>{item.stats.reps}</Text>} />
}
export default { name: 'list-crash', inject: ['ui'], apply(ctx: Context) { ctx.ui.screen('home', Home) } }
