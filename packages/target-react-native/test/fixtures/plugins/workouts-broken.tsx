import type { Context } from 'cordis'
function Workouts(): never { throw new Error('agent wrote a bug') }
export default { name: 'workouts', inject: ['ui'], apply(ctx: Context) { ctx.ui.screen('home', Workouts) } }
