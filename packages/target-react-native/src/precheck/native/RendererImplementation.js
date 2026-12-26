// Replaces react-native/Libraries/ReactNative/RendererImplementation.js. On the phone this is the
// Fabric renderer; on the host react-test-renderer renders, so these imperative APIs do nothing.
export function renderElement() { throw new Error('renderElement is not available in the pre-check') }
export const dispatchCommand = () => {}
export const findHostInstance_DEPRECATED = () => null
export const findNodeHandle = () => null
export const sendAccessibilityEvent = () => {}
export const isChildPublicInstance = () => false
export const getNodeFromInternalInstanceHandle = () => null
export const getPublicInstanceFromInternalInstanceHandle = () => null
export const getPublicInstanceFromRootTag = () => null
export function isProfilingRenderer() { return false }
