// The workspaces of one host: each is one app, a git repo of plugins (the layout is in host.ts).
// The host serves one at a time; the CLI's /workspace-* commands list them and switch.
//
//   <home>/workspaces.json     { active, list: [{ id, name, dir, createdAt, openedAt }] }
//   <home>/devices.json        paired devices: they belong to the host, so a switch keeps them
//   <home>/workspaces/<id>/    a workspace made by /workspace-new
//
// Before workspaces there was one, <home>/default, with the pairings inside it. The first start
// registers it (in place) as "default" and moves its devices.json up to <home>.
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { NativeManifest } from './compiler.ts';
import type { Project } from './host.ts';

export interface Workspace {
  /** Stable id: names the folder, and the phone keeps each workspace's data under it. */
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
  list: Workspace[];
}

export type Workspaces = ReturnType<typeof openWorkspaces>;

export function openWorkspaces(home: string, { now = Date.now }: { now?: () => number } = {}) {
  const file = join(home, 'workspaces.json');
  const devicesFile = join(home, 'devices.json');
  mkdirSync(home, { recursive: true });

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

  const ws = {
    home,
    devicesFile,
    /** In the order they were made: /workspace-list numbers them from 1. */
    list: (): readonly Workspace[] => data.list,
    active: (): Workspace => data.list.find((w) => w.id === data.active)!,

    /** A workspace by its number in the list (from 1), id or name (ignoring case). */
    find(ref: string): Workspace {
      const r = ref.trim();
      if (/^\d+$/.test(r)) {
        const w = data.list[Number(r) - 1];
        if (w) return w;
      }
      const byId = data.list.find((w) => w.id === r);
      if (byId) return byId;
      const byName = data.list.filter((w) => w.name.toLowerCase() === r.toLowerCase());
      if (byName.length === 1) return byName[0]!;
      if (byName.length > 1) throw new Error(`${byName.length} workspaces are called "${r}"; use the number from /workspace-list`);
      throw new Error(`no workspace "${r}"; /workspace-list shows them`);
    },

    /** A new, empty workspace (not yet active). The folder is made when it is opened. */
    create(name: string): Workspace {
      const n = name.trim() || 'New app';
      let id: string;
      do id = randomBytes(4).toString('hex');
      while (data.list.some((w) => w.id === id));
      const w: Workspace = { id, name: n, dir: join(home, 'workspaces', id), createdAt: now(), openedAt: 0 };
      data.list.push(w);
      save();
      return w;
    },

    rename(ref: string, name: string): Workspace {
      const n = name.trim();
      if (!n) throw new Error('give the workspace a name');
      const w = ws.find(ref);
      w.name = n;
      save();
      return w;
    },

    /** Make `id` the active one (the host has switched to it). */
    activate(id: string): Workspace {
      const w = data.list.find((x) => x.id === id);
      if (!w) throw new Error(`no workspace ${id}`);
      w.openedAt = now();
      data.active = id;
      save();
      return w;
    },
  };

  // A host without workspaces yet (a new install): start with one.
  if (!data.list.length) ws.activate(ws.create('My app').id);
  else save();
  return ws;
}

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
