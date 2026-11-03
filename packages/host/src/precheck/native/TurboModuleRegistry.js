import { nativeModule } from './modules.js'
export function get(name) { return name === 'NativeReactNativeFeatureFlagsCxx' ? null : nativeModule(name) }
export function getEnforcing(name) { return nativeModule(name) }
