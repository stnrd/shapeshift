---
name: react-native-webview
description: How to show a web page inside a plugin with react-native-webview v17, the version in this Studio. Covers sizing, loading and error states, back navigation, and messages between the page and the plugin. Load this before you import react-native-webview.
---

# Web pages (react-native-webview v17)

Use a WebView only to show web content: a page the user asked for, an embed, or HTML you write.
Don't use it for UI that React Native components can do (lists, forms, buttons): that stays
native.

## Rules

- `import { WebView } from 'react-native-webview'` (named import).
- Give it a size: `style={{ flex: 1 }}` in a parent with `flex: 1`, or a fixed height. Without one
  it is 0 high and shows nothing.
- Load `https://` pages only, or your own HTML with `source={{ html }}`. No `http://`, no `file://`.
- Keep the page away from the camera, microphone and location. Always set
  `mediaCapturePermissionGrantType="deny"` and `geolocationEnabled={false}`, and never set
  `allowFileAccess`, `allowUniversalAccessFromFileURLs` or `allowFileAccessFromFileURLs`.
- For an `https://` page, set `originWhitelist` to the sites it may navigate to
  (`['https://example.com']`). Other links then open in the phone's browser.
- Show a loading state and an error with a retry (below). A blank WebView looks broken.
- `source` objects go at module level or in `useMemo`, not inline: a new object reloads the page.

## A page with loading, error and retry

```tsx
import { useMemo, useRef, useState } from 'react'
import { ActivityIndicator, Pressable, Text, View } from 'react-native'
import { WebView } from 'react-native-webview'

function Page({ url }: { url: string }) {
  const ref = useRef<WebView>(null)
  const [loading, setLoading] = useState(true)
  const [failed, setFailed] = useState(false)
  const source = useMemo(() => ({ uri: url }), [url])

  return (
    <View style={{ flex: 1 }}>
      <WebView
        ref={ref}
        source={source}
        style={{ flex: 1 }}
        originWhitelist={[new URL(url).origin]}
        mediaCapturePermissionGrantType="deny"
        geolocationEnabled={false}
        onLoadStart={() => { setLoading(true); setFailed(false) }}
        onLoadEnd={() => setLoading(false)}
        onError={() => setFailed(true)}
        onHttpError={(e) => { if (e.nativeEvent.statusCode >= 400) setFailed(true) }}
      />
      {loading && !failed && <ActivityIndicator style={{ position: 'absolute', top: 16, alignSelf: 'center' }} />}
      {failed && (
        <View style={{ position: 'absolute', inset: 0, alignItems: 'center', justifyContent: 'center' }}>
          <Text>The page didn't load.</Text>
          <Pressable onPress={() => ref.current?.reload()}><Text>Try again</Text></Pressable>
        </View>
      )}
    </View>
  )
}
```

## Back and forward

Keep `canGoBack` from `onNavigationStateChange` and call the ref's methods:

```tsx
const [canGoBack, setCanGoBack] = useState(false)
// <WebView ref={ref} onNavigationStateChange={(s) => setCanGoBack(s.canGoBack)} ... />
{canGoBack && <Pressable onPress={() => ref.current?.goBack()}><Text>Back</Text></Pressable>}
```

Other ref methods: `goForward()`, `reload()`, `stopLoading()`.

## Messages between the page and the plugin

The page sends strings with `window.ReactNativeWebView.postMessage(...)`; the plugin gets them in
`onMessage`. Send JSON and check what arrives: a page can send anything.

```tsx
const html = `
  <button onclick="window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'tap' }))">Tap</button>
  <script>
    window.addEventListener('message', (e) => { document.body.dataset.last = e.data })
  </script>`
const source = { html } // at module level, next to html

<WebView
  source={source}
  onMessage={(e) => {
    try {
      const msg = JSON.parse(e.nativeEvent.data)
      if (msg?.type === 'tap') setTaps((n) => n + 1) // const [taps, setTaps] = useState(0)
    } catch {}
  }}
/>
// From the plugin to the page: ref.current?.postMessage('hello')
```

Use `injectedJavaScript` (a string, runs after load) only for your own `html`, never to change
other sites.
