// The projects of one host: each is one app, a git repo of plugins (the layout is in host.ts).
// The host serves one at a time; the CLI's /project-* commands list them and switch.
//
//   <home>/projects.json     { active, list: [{ id, name, dir, createdAt, openedAt }], deleted: [id] }
//   <home>/devices.json      paired devices: they belong to the host, so a switch keeps them
//   <home>/projects/<id>/    a project made by /project-new
//
// Before projects there was one, <home>/default, with the pairings inside it. The first start
// registers it (in place) as "default" and moves its devices.json up to <home>. Projects were
// called workspaces before (workspaces.json, workspaces/<id>/): the first start moves them over.
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { dirname, join, sep } from 'node:path';
import type { Engine, NativeManifest } from '@shapeshift/engine';
import { HostError } from './errors.ts';
import type { ProjectConfig } from './host.ts';
import { compileStudioSeed, copyStudioSeed } from './studio-seed.ts';

export interface Project {
  /** Stable id: names the folder, and the phone keeps each project's data under it. */
  id: string;
  name: string;
  dir: string;
  /** ms */
  createdAt: number;
  /** When it was last made the active one, ms. */
  openedAt: number;
}

interface File {
  active: string;
  list: Project[];
  /** Ids of deleted projects, for phones that still have their app data. */
  deleted?: string[];
}

export type Projects = ReturnType<typeof openProjects>;

export function openProjects(home: string, { now = Date.now }: { now?: () => number } = {}) {
  const file = join(home, 'projects.json');
  const devicesFile = join(home, 'devices.json');
  mkdirSync(home, { recursive: true });
  moveFromWorkspaces(home, file);

  let data: File;
  if (existsSync(file)) {
    data = JSON.parse(readFileSync(file, 'utf8')) as File;
  } else {
    data = { active: '', list: [] };
    const legacy = join(home, 'default');
    if (existsSync(legacy)) {
      data.list.push({ id: 'default', name: 'default', dir: legacy, createdAt: now(), openedAt: now() });
      data.active = 'default';
    }
  }
  const legacyDevices = join(home, 'default', '.shapeshift', 'devices.json');
  if (!existsSync(devicesFile) && existsSync(legacyDevices)) renameSync(legacyDevices, devicesFile);

  const save = () => writeFileSync(file, JSON.stringify(data, null, 2) + '\n');

  const projects = {
    home,
    devicesFile,
    /** In the order they were made: /project-list numbers them from 1. */
    list: (): readonly Project[] => data.list,
    active: (): Project => data.list.find((w) => w.id === data.active)!,

    /** A project by its number in the list (from 1), id or name (ignoring case). */
    find(ref: string): Project {
      const r = ref.trim();
      if (/^\d+$/.test(r)) {
        const w = data.list[Number(r) - 1];
        if (w) return w;
      }
      const byId = data.list.find((w) => w.id === r);
      if (byId) return byId;
      const byName = data.list.filter((w) => w.name.toLowerCase() === r.toLowerCase());
      if (byName.length === 1) return byName[0]!;
      if (byName.length > 1) throw new Error(`${byName.length} projects are called "${r}"; use the number from /project-list`);
      throw new Error(`no project "${r}"; /project-list shows them`);
    },

    /** A new, empty project (not yet active). The folder is made when it is opened. */
    create(name: string): Project {
      const n = name.trim() || 'New app';
      let id: string;
      do id = randomBytes(4).toString('hex');
      while (data.list.some((w) => w.id === id) || data.deleted?.includes(id));
      const w: Project = { id, name: n, dir: join(home, 'projects', id), createdAt: now(), openedAt: 0 };
      data.list.push(w);
      save();
      return w;
    },

    rename(ref: string, name: string): Project {
      const n = name.trim();
      if (!n) throw new Error('give the project a name');
      const w = projects.find(ref);
      w.name = n;
      save();
      return w;
    },

    /** Ids of the projects that were deleted. */
    deleted: (): readonly string[] => data.deleted ?? [],

    /** Whether delete() would accept this project: only folders this list made are ever removed. */
    canDelete: (p: Project) => dirname(p.dir) === join(home, 'projects') || p.dir === join(home, 'default'),

    /** Take a project off the list and delete its folder. Not the active one. */
    async delete(id: string) {
      const p = data.list.find((x) => x.id === id);
      if (!p) throw new HostError('not-found', `no project ${id}`);
      if (id === data.active) throw new HostError('invalid', `"${p.name}" is open; open another project first`);
      if (!projects.canDelete(p)) throw new HostError('invalid', `"${p.name}" is in a folder of its own (${p.dir}); delete it yourself`);
      // The list first: a folder without a project is only wasted space, a project without a folder is broken.
      data.list = data.list.filter((x) => x !== p);
      data.deleted = [...(data.deleted ?? []), id];
      save();
      await rm(p.dir, { recursive: true, force: true, maxRetries: 3 });
    },

    /** Make `id` the active one (the host has switched to it). */
    activate(id: string): Project {
      const w = data.list.find((x) => x.id === id);
      if (!w) throw new Error(`no project ${id}`);
      w.openedAt = now();
      data.active = id;
      save();
      return w;
    },
  };

  // A host without projects yet (a new install): start with one.
  if (!data.list.length) projects.activate(projects.create('My app').id);
  else save();
  return projects;
}

/**
 * Projects were called workspaces: move <home>/workspaces.json and <home>/workspaces/ to their new
 * names, once. Safe to run again after it stopped halfway.
 */
function moveFromWorkspaces(home: string, file: string) {
  const oldFile = join(home, 'workspaces.json');
  if (existsSync(file) || !existsSync(oldFile)) return;
  const oldDir = join(home, 'workspaces');
  const newDir = join(home, 'projects');
  if (existsSync(oldDir) && !existsSync(newDir)) renameSync(oldDir, newDir);
  const data = JSON.parse(readFileSync(oldFile, 'utf8')) as File;
  for (const p of data.list) if (p.dir.startsWith(oldDir + sep)) p.dir = join(newDir, p.dir.slice(oldDir.length + 1));
  writeFileSync(file, JSON.stringify(data, null, 2) + '\n');
  rmSync(oldFile);
}

/**
 * Make `dir` a project for this Studio build: create it with shapeshift.json if it is new, move it
 * to the current build if it was made for an older one, and give it the Studio's own plugin if it
 * has none. Its plugins only use what that build had, and the current build has at least that
 * (native modules only get added).
 */
export async function prepareProject(dir: string, fingerprint: ProjectConfig['fingerprint'], nativeManifest: NativeManifest, log: (msg: string) => void = () => {}, engine?: Engine): Promise<ProjectConfig> {
  mkdirSync(join(dir, 'plugins'), { recursive: true });
  if (copyStudioSeed(dir)) log(`added the Studio itself to this project (plugins/@studio)`);
  // Its compiled code and hash, so a phone that connects gets a state that has it (see studio-seed.ts).
  if (engine) await compileStudioSeed(dir, engine, nativeManifest);
  const configFile = join(dir, 'shapeshift.json');
  if (!existsSync(configFile)) {
    writeFileSync(configFile, JSON.stringify({ name: 'studio-app', fingerprint, nativeManifest }, null, 2) + '\n');
    log(`created project ${dir}`);
  }
  const config = JSON.parse(readFileSync(configFile, 'utf8')) as ProjectConfig;
  if (JSON.stringify(config.fingerprint) !== JSON.stringify(fingerprint) || JSON.stringify(config.nativeManifest ?? {}) !== JSON.stringify(nativeManifest)) {
    Object.assign(config, { fingerprint, nativeManifest });
    writeFileSync(configFile, JSON.stringify(config, null, 2) + '\n');
    log(`updated project to the current Studio build (native: ${fingerprint.native || 'none'})`);
  }
  return config;
}
