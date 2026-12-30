module.exports = {
  preset: '@react-native/jest-preset',
  setupFiles: ['./jest.setup.js'],
  // The Studio's own tests, and the chrome plugin's: the chrome is a plugin, not a package with a
  // test runner of its own, and both sides share this jest setup (the same React, the same mocks).
  roots: ['<rootDir>', '<rootDir>/../../packages/studio-plugin/test'],
  // @noble/hashes ships ES modules; the Studio's state imports @shapeshift/runtime, which uses it.
  // So does Cordis (with cosmokit), which the demo test gives a real plugin runtime.
  // @shapeshift/* are workspace packages (TypeScript source, resolved through a symlink): they need
  // the same transform as the app's own code, the chrome plugin included.
  transformIgnorePatterns: ['node_modules/(?!((jest-)?react-native|@react-native(-community)?|@noble|cordis|cosmokit|@shapeshift)/)'],
};
