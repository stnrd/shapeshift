// The plugin set: plugin name -> content hash of its compiled code. It lives in plugins.lock.json,
// committed with every checkpoint, and this is the one place that reads, writes and compares it.
//
// Next to it, plugins.sources.json says where the source of each version in the set is: plugin
// name -> the git tree id of plugins/<name>/ when that version was compiled. A plugin the
// pre-check held back keeps its previous hash and source, so the source at HEAD can be newer than
// what the phone runs; export takes each plugin from its tree (docs/export.md §4.1). The tree id
// is known before the checkpoint is committed, unlike the commit's own id.
import type { PluginSet } from '@shapeshift/protocol';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const LOCK_FILE = 'plugins.lock.json';
export const SOURCES_FILE = 'plugins.sources.json';

/** Plugin name -> git tree id of plugins/<name>/ for the version in the plugin set. */
export type PluginSources = Record<string, string>;

/** The set in project `dir`; empty when there is no lock file yet. A broken file throws. */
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

/** The sources in project `dir`; empty when there is no file (projects from before it existed). */
export function readPluginSources(dir: string): PluginSources {
  const file = join(dir, SOURCES_FILE);
  return existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as PluginSources) : {};
}

export function writePluginSources(dir: string, sources: PluginSources) {
  writeFileSync(join(dir, SOURCES_FILE), JSON.stringify(sources, null, 2) + '\n');
}
