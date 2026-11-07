// react-native-webview, mocked for the smoke test. The real <WebView> is a native component.
// Here: a View in place of the page (the agent's testID kept), load events fired once on mount,
// and ref methods (goBack, reload, injectJavaScript, postMessage, ...) that do nothing.
import React from 'react'
import { View } from 'react-native'
import { calls } from './modules.js'

const call = (name) => calls.push('webview.' + name)
const url = (source) => (source && typeof source.uri === 'string' ? source.uri : 'about:blank')

class WebView extends React.Component {
  componentDidMount() {
    call('load')
    const nativeEvent = { url: url(this.props.source), title: '', loading: false, canGoBack: false, canGoForward: false, lockIdentifier: 0 }
    this.props.onLoadStart?.({ nativeEvent: { ...nativeEvent, loading: true } })
    this.props.onLoadProgress?.({ nativeEvent: { ...nativeEvent, progress: 1 } })
    this.props.onLoad?.({ nativeEvent })
    this.props.onLoadEnd?.({ nativeEvent })
    this.props.onNavigationStateChange?.(nativeEvent)
  }

  goBack() { call('goBack') }
  goForward() { call('goForward') }
  reload() { call('reload') }
  stopLoading() { call('stopLoading') }
  injectJavaScript() { call('injectJavaScript') }
  requestFocus() { call('requestFocus') }
  postMessage() { call('postMessage') }
  clearFormData() { call('clearFormData') }
  clearCache() { call('clearCache') }
  clearHistory() { call('clearHistory') }

  render() {
    return React.createElement(View, { testID: this.props.testID ?? 'WebView', style: this.props.style, children: this.props.children })
  }
}

export const webview = { __esModule: true, WebView, default: WebView }
