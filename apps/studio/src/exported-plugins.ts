// The plugins of an exported app, in the order of the lock. `shapeshift export` overwrites this
// file with static imports of the app's plugins (docs/export.md §2); in the Studio it is empty and
// unused (only studio-shell.export.tsx imports it).
import type { Context } from 'cordis';

export interface ExportedPlugin {
  name: string;
  inject?: string[];
  apply(ctx: Context): void | Promise<void>;
}

export const plugins: ExportedPlugin[] = [];
