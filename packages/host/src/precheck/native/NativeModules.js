import { nativeModule } from './modules.js'
export default new Proxy({}, { get: (_, k) => (typeof k === 'string' && k !== 'then' ? nativeModule(k) : undefined) })
