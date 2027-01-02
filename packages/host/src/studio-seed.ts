// The Studio's own plugin: `plugins/@studio` in a project is the UI the user sees (welcome, chat,
// checkpoints, the Change button, the empty home), and this folder is where every project gets it.
//
//   packages/host/studio-seed/plugins/@studio/   the source: one plugin, like the app's own
//
// A project is seeded once, when it is prepared: after that the folder is the project's (and the
// agent's) like any other plugin. /reset removes every plugin except this one, so "start from
// scratch" still leaves a phone with an interface.
import { cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Engine } from '@shapeshift/engine';
import { STUDIO_PLUGIN } from '@shapeshift/protocol';
import { readPluginSet, readPluginSources, writePluginSet, writePluginSources } from './plugin-set.ts';

/** The folder a project's plugins/@studio is copied from: packages/host/studio-seed/plugins. */
export const STUDIO_SEED = fileURLToPath(new URL('../studio-seed/plugins', import.meta.url));

/** Whether this project has the Studio's plugin (a project from before it always gets it). */
export const hasStudio = (dir: string) => existsSync(join(dir, 'plugins', STUDIO_PLUGIN));

/** Copy plugins/@studio into `dir` when it has none. False when it was already there. */
export function copyStudioSeed(dir: string): boolean {
  if (hasStudio(dir)) return false;
  cpSync(join(STUDIO_SEED, STUDIO_PLUGIN), join(dir, 'plugins', STUDIO_PLUGIN), { recursive: true });
  return true;
}

/**
 * Put the project's Studio in the plugin set: its compiled code in the cache the phones read, and
 * its hash in plugins.lock.json. Without the hash, a phone that connects would unload the Studio it
 * is drawing with (a state without a plugin unloads it) and have nothing left. Only compiles when
 * the set doesn't have it yet: after that, a turn does.
 */
export async function compileStudioSeed(dir: string, engine: Engine, nativeManifest: Record<string, string>): Promise<string | undefined> {
  const lock = readPluginSet(dir);
  const known = lock[STUDIO_PLUGIN];
  if (known) return known;
  if (!hasStudio(dir)) return undefined;
  let built;
  try {
    built = await engine.compile(join(dir, 'plugins', STUDIO_PLUGIN, 'index.tsx'), { nativeManifest });
  } catch (e) {
    // A project with a Studio that doesn't compile still has to open: the agent (or /studio-restore)
    // fixes it, and the next compile puts it in the set.
    return undefined;
  }
  const cache = join(dir, '.shapeshift', 'cache');
  mkdirSync(cache, { recursive: true });
  writeFileSync(join(cache, built.hash + '.js'), built.code);
  if (built.map) writeFileSync(join(cache, built.hash + '.js.map'), built.map);
  writePluginSet(dir, { ...lock, [STUDIO_PLUGIN]: built.hash });
  return built.hash;
}

/**
 * Put the seed's Studio back over the project's own: copy the sources in and compile them. The
 * caller commits, so the restore is a checkpoint like any other (and can be undone).
 */
export async function restoreStudioSeed(dir: string, engine: Engine, nativeManifest: Record<string, string>): Promise<string> {
  rmSync(join(dir, 'plugins', STUDIO_PLUGIN), { recursive: true, force: true });
  cpSync(join(STUDIO_SEED, STUDIO_PLUGIN), join(dir, 'plugins', STUDIO_PLUGIN), { recursive: true });
  const built = await engine.compile(join(dir, 'plugins', STUDIO_PLUGIN, 'index.tsx'), { nativeManifest });
  const cache = join(dir, '.shapeshift', 'cache');
  mkdirSync(cache, { recursive: true });
  writeFileSync(join(cache, built.hash + '.js'), built.code);
  if (built.map) writeFileSync(join(cache, built.hash + '.js.map'), built.map);
  writePluginSet(dir, { ...readPluginSet(dir), [STUDIO_PLUGIN]: built.hash });
  return built.hash;
}
