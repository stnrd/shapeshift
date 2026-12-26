import { nativeModule } from './modules.js'
const UIManager = new Proxy({
  getViewManagerConfig: () => ({ Commands: {} }),
  hasViewManagerConfig: () => true,
  getConstants: () => ({}),
}, { get: (t, k) => (k in t ? t[k] : nativeModule('UIManager')[k]) })
export default UIManager
