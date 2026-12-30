// The Studio's own plugin, as the host ships it into a project: packages/studio-plugin/src, copied
// in as `plugins/studio`. It is the chrome the user sees, so it is also the chrome they can edit:
// "make the chat a dock at the bottom" is an ordinary change to an ordinary plugin folder.
//
// The phone also carries this same code compiled in, so a project without one (or with one that
// breaks) still boots, pairs and can be fixed (§4.5 of apps/studio/docs/studio-as-a-plugin.md).
import { STUDIO_PLUGIN } from '@shapeshift/protocol';
import { cpSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** The Shapeshift repo this host runs from (as export-cli.ts does it). */
const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

/** Where the sources are in this checkout. */
export const STUDIO_PLUGIN_SOURCE = join(REPO, 'packages', 'studio-plugin', 'src');

/**
 * Put the Studio's plugin in project `dir` when it has none: new projects, projects from before
 * the Studio was a plugin, and the first open of a build that has it. An existing folder is left
 * alone, edits and all. Returns whether it copied anything.
 */
export function seedStudioPlugin(dir: string, log: (msg: string) => void = () => {}): boolean {
  const target = join(dir, 'plugins', STUDIO_PLUGIN);
  if (existsSync(target)) return false;
  if (!existsSync(STUDIO_PLUGIN_SOURCE)) {
    // An installed host (not a checkout) has no sources to copy: the phone's built-in Studio then
    // stays in charge, and the project simply has no editable chrome.
    log(`no ${STUDIO_PLUGIN} plugin sources at ${STUDIO_PLUGIN_SOURCE}; the project opens without an editable Studio`);
    return false;
  }
  cpSync(STUDIO_PLUGIN_SOURCE, target, { recursive: true });
  log(`added the Studio itself to ${join('plugins', STUDIO_PLUGIN)}: it can be edited like any app`);
  return true;
}
