import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';

// The real WebView is a native component; the mock records the props it gets.
jest.mock('react-native-webview', () => {
  const R = require('react');
  class WebView extends R.Component {
    goBack() {}
    render() {
      return null;
    }
  }
  return { __esModule: true, default: WebView, WebView };
});

import RawWebView from 'react-native-webview';
import { LOCKED_PROPS, webview } from '../src/platform/webview';

const render = (el: React.ReactElement) => {
  let r!: TestRenderer.ReactTestRenderer;
  act(() => {
    r = TestRenderer.create(el);
  });
  return r.root.findByType(RawWebView as any).props;
};

test('forces the locked props over what the plugin passes', () => {
  const props = render(
    <webview.WebView
      source={{ uri: 'https://example.com' }}
      mediaCapturePermissionGrantType="grant"
      geolocationEnabled
      allowFileAccess
      allowFileAccessFromFileURLs
      allowUniversalAccessFromFileURLs
    />,
  );
  expect(props).toMatchObject(LOCKED_PROPS);
  expect(props.source).toEqual({ uri: 'https://example.com' });
});

test('passes the ref through to the real WebView', () => {
  const ref = React.createRef<any>();
  render(<webview.WebView ref={ref} source={{ html: '<p>hi</p>' }} />);
  expect(ref.current).toBeInstanceOf(RawWebView);
});

test('a plugin compiled to CommonJS gets the locked WebView as its default import', () => {
  expect(webview.__esModule).toBe(true);
  expect(webview.default).toBe(webview.WebView);
  expect(webview.WebView).not.toBe(RawWebView);
});
