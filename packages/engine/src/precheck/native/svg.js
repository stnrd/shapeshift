// react-native-svg, mocked for the smoke test. The real elements are native components (RNSVG*).
// Here: every element is a View that keeps its children, so a plugin's icons and charts render
// (and a string inside <Svg> outside its <Text> is still reported like on the phone).
// Every element and function of the real package must be a key of the mock (see reanimated.js).
import React from 'react'
import { Text as ReactNativeText, View } from 'react-native'
import { calls } from './modules.js'

const element = (name) => {
  const C = React.forwardRef((props, ref) =>
    React.createElement(View, { ref, testID: props.testID ?? 'svg.' + name, style: props.style }, props.children),
  )
  C.displayName = name
  return C
}
// <Text>, <TSpan>, <TextPath>: a Text, so their strings are allowed.
const textElement = (name) => {
  const C = (props) => React.createElement(ReactNativeText, null, props.children)
  C.displayName = name
  return C
}

const ELEMENTS = [
  'Svg', 'Circle', 'ClipPath', 'Defs', 'Ellipse', 'ForeignObject', 'G', 'Image', 'Line', 'LinearGradient',
  'Marker', 'Mask', 'Path', 'Pattern', 'Polygon', 'Polyline', 'RadialGradient', 'Rect', 'Stop', 'Symbol', 'Use',
  'Filter', 'FeBlend', 'FeColorMatrix', 'FeComponentTransfer', 'FeComposite', 'FeConvolveMatrix',
  'FeDiffuseLighting', 'FeDisplacementMap', 'FeDistantLight', 'FeDropShadow', 'FeFlood', 'FeFuncA', 'FeFuncB',
  'FeFuncG', 'FeFuncR', 'FeGaussianBlur', 'FeImage', 'FeMerge', 'FeMergeNode', 'FeMorphology', 'FeOffset',
  'FePointLight', 'FeSpecularLighting', 'FeSpotLight', 'FeTile', 'FeTurbulence', 'Shape',
]
const svg = Object.fromEntries(ELEMENTS.map((name) => [name, element(name)]))
for (const name of ['Text', 'TSpan', 'TextPath']) svg[name] = textElement(name)

// SVG from a string or a URL: a View in its place.
const fromSource = (name) => {
  const C = (props) => (calls.push('svg.' + name), React.createElement(View, { testID: props.testID ?? 'svg.' + name, style: props.style }))
  C.displayName = name
  return C
}
for (const name of ['SvgXml', 'SvgUri', 'SvgFromXml', 'SvgFromUri', 'SvgCss', 'SvgCssUri', 'SvgWithCss', 'SvgWithCssUri', 'LocalSvg', 'WithLocalSvg']) {
  svg[name] = fromSource(name)
}

const fallback = (target) =>
  new Proxy(target, {
    get(t, key) {
      if (key in t || typeof key === 'symbol' || key === '__esModule' || key === 'then') return t[key]
      t[key] = /^[A-Z]/.test(key) ? element(key) : () => undefined
      return t[key]
    },
  })

export const reactNativeSvg = fallback({
  __esModule: true,
  default: svg.Svg,
  ...svg,
  parse: () => null,
  camelCase: (s) => String(s).replace(/[-:]([a-z])/g, (_, c) => c.toUpperCase()),
  fetchText: () => Promise.resolve(''),
  inlineStyles: (x) => x,
  SvgAst: svg.SvgXml,
  loadLocalRawResource: () => Promise.resolve(''),
})
