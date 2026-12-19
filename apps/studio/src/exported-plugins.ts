// The plugins of an exported app, in the order of the lock. `shapeshift export` overwrites this
// file with static imports of the app's plugins (docs/export.md §2); in the Studio it is empty and
// unused (only studio-shell.export.tsx imports it).
import type { Context } from 'cordis';
import { View } from 'react-native';

export interface ExportedPlugin {
  name?: string;
  inject?: string[];
  apply(ctx: Context): void | Promise<void>;
}

/** Folder name -> plugin. */
export const plugins: [string, ExportedPlugin][] = [];

/**
 * The app's root view: GestureHandlerRootView when a plugin uses react-native-gesture-handler,
 * otherwise a plain View.
 */
export const Root = View;
