module.exports = {
  presets: ['module:@react-native/babel-preset'],
  plugins: [
    // cordis (ESM, node_modules) uses class `static {}` blocks, which the RN preset does not lower.
    // Plugins sent to the phone still must not use them (the plugin compiler rejects them, so
    // Studio and Export behave the same); this only covers the Studio's own bundle.
    '@babel/plugin-transform-class-static-block',
    // Reanimated 4: must be the last plugin.
    'react-native-worklets/plugin',
  ],
};
