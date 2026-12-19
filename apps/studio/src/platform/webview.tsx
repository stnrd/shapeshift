// react-native-webview as plugins get it, with the page's access to the device locked down. A page
// is third-party content, and without this it gets the Studio's OS permissions: the camera is
// usually granted already, by the pairing scanner. The skill tells the agent to set these props;
// here they are forced, whatever the plugin passes.
//
// A stopgap until the per-plugin permission gate (docs/native-modules.md §4.5, §5.5). On Android
// no prop denies the camera or microphone to a page, so the library is patched to deny them
// (patches/react-native-webview@17.1.0.patch).
import RawWebView from 'react-native-webview';
import type { WebViewProps } from 'react-native-webview';

export const LOCKED_PROPS = {
  mediaCapturePermissionGrantType: 'deny', // iOS: camera and microphone
  geolocationEnabled: false, // Android; iOS has no location permission to hand out
  allowFileAccess: false,
  allowFileAccessFromFileURLs: false,
  allowUniversalAccessFromFileURLs: false,
} as const satisfies Partial<WebViewProps>;

// React 19 passes `ref` as a prop, so goBack(), injectJavaScript() and the rest still reach the
// real WebView.
function LockedWebView(props: WebViewProps) {
  return <RawWebView {...props} {...LOCKED_PROPS} />;
}

const WebView = LockedWebView as unknown as typeof RawWebView;

// __esModule: plugins are compiled to CommonJS, and esbuild's interop only reads `default` with it.
export const webview = { __esModule: true, WebView, default: WebView };

// In an exported app Metro bundles the plugins, and their 'react-native-webview' is this file
// (docs/export.md §4.3), so these are the exports a plugin can use.
export { WebView };
export default WebView;
