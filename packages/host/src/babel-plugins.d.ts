// Babel plugins without bundled types.
declare module '@babel/plugin-transform-block-scoping' {
  import type { PluginItem } from '@babel/core';
  const plugin: PluginItem;
  export default plugin;
}
