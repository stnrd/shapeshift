module.exports = {
  preset: '@react-native/jest-preset',
  // @noble/hashes ships ES modules; the Studio's state imports @shapeshift/runtime, which uses it.
  transformIgnorePatterns: ['node_modules/(?!((jest-)?react-native|@react-native(-community)?|@noble)/)'],
};
