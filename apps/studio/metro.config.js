const path = require('path');
const { getDefaultConfig, mergeConfig } = require('@react-native/metro-config');

// Monorepo: pnpm hoists packages to the workspace root (node-linker=hoisted), so Metro watches
// the root and looks for node_modules there too. The workspace packages (@shapeshift/runtime,
// @shapeshift/protocol, @shapeshift/target-react-native) are symlinks to their TypeScript source under packages/.
const WORKSPACE_ROOT = path.resolve(__dirname, '../..');

// Export builds: SHAPESHIFT_TARGET=export makes Metro pick X.export.tsx over
// X.tsx wherever both exist (the way it picks X.ios.tsx on iOS), so the Studio-only code behind
// src/studio-shell.tsx is never opened. Plugins import their API from '@shapeshift/runtime'; in
// an export that is the plugin API bound to the app's core, not the Studio's runtime package. And
// their web view is the Studio's locked-down one, as in the Studio (src/platform/webview.tsx).
const exportMode = process.env.SHAPESHIFT_TARGET === 'export';
const WEBVIEW = path.join(__dirname, 'src', 'platform', 'webview.tsx');
const defaults = getDefaultConfig(__dirname);
const sourceExts = exportMode
  ? [...defaults.resolver.sourceExts.map((ext) => `export.${ext}`), ...defaults.resolver.sourceExts]
  : defaults.resolver.sourceExts;

/** @type {import('@react-native/metro-config').MetroConfig} */
const config = {
  watchFolders: [WORKSPACE_ROOT],
  resolver: {
    nodeModulesPaths: [path.join(__dirname, 'node_modules'), path.join(WORKSPACE_ROOT, 'node_modules')],
    sourceExts,
    ...(exportMode
      ? {
          resolveRequest: (context, moduleName, platform) => {
            if (moduleName === '@shapeshift/runtime') moduleName = '@shapeshift/runtime/plugin-api';
            if (moduleName === 'react-native-webview' && context.originModulePath !== WEBVIEW) moduleName = WEBVIEW;
            return context.resolveRequest(context, moduleName, platform);
          },
        }
      : {}),
  },
};

module.exports = mergeConfig(defaults, config);
