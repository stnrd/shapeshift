// Native boundary of React Native, mocked. Everything above it (View, Text, Pressable, ScrollView,
// FlatList/VirtualizedList, TextInput, StyleSheet, Animated, ...) is the real RN 0.88.1 JS.
// Native components become host components named after their native view (RCTView, RCTText, ...);
// TurboModules become objects whose methods do nothing, with the constants the JS side reads at startup.
const WINDOW = { width: 390, height: 844, scale: 3, fontScale: 1 }

const CONSTANTS = {
  PlatformConstants: {
    isTesting: true, reactNativeVersion: { major: 0, minor: 88, patch: 1, prerelease: null },
    forceTouchAvailable: false, osVersion: '18.0', systemName: 'iOS', interfaceIdiom: 'phone', isDisableAnimations: true,
    isMacCatalyst: false,
  },
  DeviceInfo: { Dimensions: { window: WINDOW, screen: WINDOW }, isIPhoneX_deprecated: true },
  I18nManager: { isRTL: false, doLeftAndRightSwapInRTL: true, localeIdentifier: 'en_US' },
  SourceCode: { scriptURL: 'shapeshift://precheck' },
  StatusBarManager: { HEIGHT: 47, DEFAULT_BACKGROUND_COLOR: 0 },
  KeyboardObserver: {},
  NativeAccessibilityManager: {},
  AccessibilityInfo: {},
  Appearance: {},
  BlobModule: { BLOB_URI_SCHEME: 'content', BLOB_URI_HOST: null },
  Networking: {},
  ImageLoader: {},
  ReactNativeFeatureFlagsCxx: {},
}
const RETURNS = {
  getColorScheme: () => 'light',
  getCurrentBoolValue: () => false,
  isReduceMotionEnabled: (cb) => cb && cb(false),
  getSize: () => Promise.resolve({ width: 100, height: 100 }),
  prefetchImage: () => Promise.resolve(true),
  queryCache: () => Promise.resolve({}),
  // Linking hands its native result straight to the caller, so a plugin that does
  // `Linking.getInitialURL().then(...)` would throw on undefined: this phone has no URLs.
  getInitialURL: () => Promise.resolve(null),
  getLastURL: () => Promise.resolve(null),
  openURL: () => Promise.resolve(true),
  canOpenURL: () => Promise.resolve(true),
}

export const calls = [] // every native call the JS side made, for the report
const cache = new Map()
export function nativeModule(name) {
  if (!cache.has(name)) {
    const constants = CONSTANTS[name] ?? {}
    cache.set(name, new Proxy({ getConstants: () => constants, ...constants }, {
      get(target, key) {
        if (key in target) return target[key]
        if (typeof key !== 'string' || key === 'then') return undefined
        return (...args) => { calls.push(name + '.' + key); return RETURNS[key] ? RETURNS[key](...args) : undefined }
      },
    }))
  }
  return cache.get(name)
}

// ReactNativeFeatureFlags read these synchronously; all false/default is the stable behaviour.
export const featureFlags = new Proxy({}, { get: (_, key) => (key === 'then' ? undefined : () => false) })
