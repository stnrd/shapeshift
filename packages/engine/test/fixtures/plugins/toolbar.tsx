import { Text } from 'react-native'
import type { Context } from 'cordis'
export default {
  name: 'toolbar',
  inject: ['ui'],
  apply(ctx: Context) {
    ctx.ui.add('toolbar', () => <Text testID="tb-b">B</Text>, { order: 2 })
    ctx.ui.add('toolbar', () => <Text testID="tb-a">A</Text>, { order: 1 })
  },
}
