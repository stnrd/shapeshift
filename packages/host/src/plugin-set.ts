// The plugin set: plugin name -> content hash of its compiled code. It lives in plugins.lock.json,
// committed with every checkpoint, and this is the one place that reads, writes and compares it.
import type { PluginSet } from '@shapeshift/protocol';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const LOCK_FILE = 'plugins.lock.json';

/** The set in workspace `dir`; empty when there is no lock file yet. A broken file throws. */
export function readPluginSet(dir: string): PluginSet {
  const file = join(dir, LOCK_FILE);
  return existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as PluginSet) : {};
}

export function writePluginSet(dir: string, set: PluginSet) {
  writeFileSync(join(dir, LOCK_FILE), JSON.stringify(set, null, 2) + '\n');
}

/** A string that is equal for equal sets, whatever order the names are in. */
export const pluginSetKey = (set: PluginSet) => JSON.stringify(Object.entries(set).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));

export const samePluginSet = (a: PluginSet, b: PluginSet) => pluginSetKey(a) === pluginSetKey(b);
