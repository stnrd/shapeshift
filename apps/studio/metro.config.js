const path = require('path');
const { getDefaultConfig, mergeConfig } = require('@react-native/metro-config');

// The Studio still runs the prototype's phone-side files directly (runtime.js, data.js,
// device.js) until they move into packages/runtime. They are imported as
// `@shapeshift/proto/<name>`; their own imports (@noble/hashes, cordis) resolve as if imported
// from the Studio, so there is exactly one copy of every package in the bundle.
//
// Monorepo: pnpm hoists packages to the workspace root (node-linker=hoisted), so Metro watches
// the root and looks for node_modules there too.
const WORKSPACE_ROOT = path.resolve(__dirname, '../..');
const PROTO_SRC = path.resolve(__dirname, '../../../shapeshift-experiment/spikes/runtime-proto/src');
const STUDIO_ENTRY = path.join(__dirname, 'index.js');

/** @type {import('@react-native/metro-config').MetroConfig} */
const config = {
  watchFolders: [WORKSPACE_ROOT, PROTO_SRC],
  resolver: {
    nodeModulesPaths: [path.join(__dirname, 'node_modules'), path.join(WORKSPACE_ROOT, 'node_modules')],
    resolveRequest(context, moduleName, platform) {
      if (moduleName.startsWith('@shapeshift/proto/')) {
        const file = path.join(PROTO_SRC, moduleName.slice('@shapeshift/proto/'.length) + '.js');
        return { type: 'sourceFile', filePath: file };
      }
      const fromProto = context.originModulePath.startsWith(PROTO_SRC + path.sep);
      if (fromProto && !moduleName.startsWith('.')) {
        return context.resolveRequest({ ...context, originModulePath: STUDIO_ENTRY }, moduleName, platform);
      }
      return context.resolveRequest(context, moduleName, platform);
    },
  },
};

module.exports = mergeConfig(getDefaultConfig(__dirname), config);
