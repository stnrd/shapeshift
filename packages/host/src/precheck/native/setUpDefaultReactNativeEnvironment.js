// Replaces react-native/src/private/setup/setUpDefaultReactNativeEnvironment.js (loaded with that
// file's directory as resolveDir). On the phone this installs native-backed timers, a Promise
// polyfill, XHR, DevTools and LogBox; on the host the engine's own timers and Promise must stay.
// Globals and ErrorUtils come from native/globals.js; this keeps the DOM classes.
let initialized = false
export default function setUpDefaultReactNativeEnvironment() {
  if (initialized) return
  initialized = true
  require('./setUpDOM').default()
}
