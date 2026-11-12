module.exports = {
  preset: '@react-native/jest-preset',
  setupFiles: ['./jest.setup.js'],
  // @noble/hashes ships ES modules; the Studio's state imports @shapeshift/runtime, which uses it.
  // So does Cordis (with cosmokit), which the demo test gives a real plugin runtime.
  transformIgnorePatterns: ['node_modules/(?!((jest-)?react-native|@react-native(-community)?|@noble|cordis|cosmokit)/)'],
};
