const path = require('path');
const { getDefaultConfig, mergeConfig } = require('@react-native/metro-config');

// Monorepo: pnpm hoists packages to the workspace root (node-linker=hoisted), so Metro watches
// the root and looks for node_modules there too. The workspace packages (@shapeshift/runtime,
// @shapeshift/protocol) are symlinks to their TypeScript source under packages/.
const WORKSPACE_ROOT = path.resolve(__dirname, '../..');

/** @type {import('@react-native/metro-config').MetroConfig} */
const config = {
  watchFolders: [WORKSPACE_ROOT],
  resolver: {
    nodeModulesPaths: [path.join(__dirname, 'node_modules'), path.join(WORKSPACE_ROOT, 'node_modules')],
  },
};

module.exports = mergeConfig(getDefaultConfig(__dirname), config);
