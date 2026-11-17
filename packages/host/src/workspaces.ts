// Preparing a workspace for this Studio build: a new one gets shapeshift.json, an old one is moved
// to the current build.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { NativeManifest } from './compiler.ts';
import type { Project } from './host.ts';

/**
 * Make `dir` a workspace for this Studio build: create it with shapeshift.json if it is new, and
 * move it to the current build if it was made for an older one. Its plugins only use what that
 * build had, and the current build has at least that (native modules only get added).
 */
export function prepareWorkspace(dir: string, fingerprint: Project['fingerprint'], nativeManifest: NativeManifest, log: (msg: string) => void = () => {}): Project {
  mkdirSync(join(dir, 'plugins'), { recursive: true });
  const projectFile = join(dir, 'shapeshift.json');
  if (!existsSync(projectFile)) {
    writeFileSync(projectFile, JSON.stringify({ name: 'studio-app', fingerprint, nativeManifest }, null, 2) + '\n');
    log(`created workspace ${dir}`);
  }
  const project = JSON.parse(readFileSync(projectFile, 'utf8')) as Project;
  if (JSON.stringify(project.fingerprint) !== JSON.stringify(fingerprint) || JSON.stringify(project.nativeManifest ?? {}) !== JSON.stringify(nativeManifest)) {
    Object.assign(project, { fingerprint, nativeManifest });
    writeFileSync(projectFile, JSON.stringify(project, null, 2) + '\n');
    log(`updated workspace to the current Studio build (native: ${fingerprint.native || 'none'})`);
  }
  return project;
}
