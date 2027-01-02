// startHost(): a running host that a program can drive. `shapeshift serve` (cli.ts) is one such program:
// it adds the options, the pairing QR code, the menu and the log lines.
//
//   project (git checkpoints) + compiler + pre-checks + chat bridge -> coding agent -> LLM
//   + the device link (WebSocket) the Studio app connects to
//
// The host serves one project (app) at a time. Each project has its own agent: a switch closes it and
// starts one in the new project. What can't be done throws a HostError (errors.ts).
import { ROOT, type Fingerprint, type History } from '@shapeshift/protocol';
import { createEngine } from '@shapeshift/engine';
import { reactNative } from '@shapeshift/target-react-native';
import { NATIVE_MODULES, OLDER_STUDIO_BUILDS, STUDIO_FINGERPRINT } from '@shapeshift/target-react-native/native';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import type { AgentBackend, AgentModel } from './agent/backend.ts';
import { binPaths, detectAgent } from './agent/detect.ts';
import { createBackend, HARNESSES, isHarness, type Harness, type HarnessName } from './agent/registry.ts';
import { changedAt, readHistory } from './checkpoints.ts';
import { createChat, type Chat, type ChatEmit, type ChatOptions } from './chat.ts';
import { HostError } from './errors.ts';
import { createHost, type Host, type HostEvent, type Phone } from './host.ts';
import { openProjects, prepareProject, type Project } from './projects.ts';

/**
 * The native modules plugins may import: those in the current Studio build that the older builds
 * have as well. By name: whether another version of a module will do was decided when the build was
 * listed (OLDER_STUDIO_BUILDS), and dropping the module would break the apps that use it.
 */
export function nativeModulesOf(olderBuilds: readonly Fingerprint[], modules: Readonly<Record<string, string>> = NATIVE_MODULES): Record<string, string> {
  const names = olderBuilds.map((b) => new Set((b['native'] ?? '').split(',').map((m) => m.slice(0, m.lastIndexOf('@')))));
  return Object.fromEntries(Object.entries(modules).filter(([name]) => names.every((n) => n.has(name))));
}

/** Native modules that plugins may import: name -> version. */
export const NATIVE_MANIFEST = nativeModulesOf(OLDER_STUDIO_BUILDS);

export interface StartOptions {
  /** Where the projects and pairings are kept. Default: ~/.shapeshift. */
  home?: string;
  /** Serve only the project in this folder, with its pairings inside it: no list, no switching. */
  project?: string | undefined;
  port?: number;
  /** The interface to listen on. Default: 127.0.0.1. */
  bind?: string;
  /** The address the phone uses, put in the pairing code. Default: ws://localhost:<port>. */
  publicUrl?: string;
  /** The coding agent (HARNESSES). Default: the first one installed. */
  agent?: string | undefined;
  /** Its binary. Default: found on PATH. */
  agentBin?: string | undefined;
  /** Its model: provider/id, or just id for the agent's own provider. */
  model?: string | undefined;
  /** Check every change (type check and test render) before it is pushed. Default: on. */
  precheck?: boolean;
  /** Automatic fix rounds per turn. */
  maxFixes?: number;
  /** Refuse a phone with a different Studio build. Default: on. */
  checkFingerprint?: boolean;
  /** Older Studio builds to accept too. Default: OLDER_STUDIO_BUILDS. */
  olderBuilds?: readonly Fingerprint[];
  log?: (msg: string) => void;
}

export type RunningEvent =
  /** Another project is being served. */
  | { type: 'project'; id: string }
  /** The list of projects changed: a new one, one gone, or another name. */
  | { type: 'projects' }
  /** The list of phones changed: one paired, connected, disconnected or was removed. */
  | { type: 'phones' }
  /** The checkpoint list of the project being served changed: after a turn, an undo or a reset. */
  | { type: 'history'; project: string }
  /** What the chat of the project being served shows, as it happens (`turn-end` says how a turn went). */
  | { type: 'chat'; project: string; event: ChatEmit }
  /** What a phone reports, and code sent to it. */
  | { type: 'device'; event: HostEvent };

export interface ProjectInfo extends Readonly<Project> {
  /** When its app last changed (a turn, an undo, a reset), ms; when it was made, if it never did. */
  changedAt: number;
}

export type RunningHost = Awaited<ReturnType<typeof startHost>>;

/** The link the phone opens to pair; the QR code holds it too (apps/studio/src/platform/deeplink.ts). */
export const pairLink = (p: { url: string; token: string }) => `shapeshift://pair?url=${encodeURIComponent(p.url)}&token=${p.token}`;

function findAgent(wanted: string | undefined, wantedBin: string | undefined): { name: HarnessName; bin: string } {
  const name = wanted ?? detectAgent();
  if (!name) throw new HostError('agent-failed', `no coding agent found. Install one of these and start again:\n${Object.values(HARNESSES).map((h) => `  ${h.title}: ${h.install}`).join('\n')}`);
  if (!isHarness(name)) throw new HostError('invalid', `unknown --agent "${name}"; one of: ${Object.keys(HARNESSES).join(', ')}`);
  const harness = HARNESSES[name];
  const bin = [wantedBin, ...binPaths(harness.bin)].find((c): c is string => !!c && existsSync(c));
  if (!bin) throw new HostError('agent-failed', `${harness.bin} not found; install ${harness.title} (${harness.install}) or pass --agent-bin <path>`);
  return { name, bin };
}

export async function startHost({
  home = join(homedir(), '.shapeshift'),
  project: only,
  port = 8787,
  bind = '127.0.0.1',
  publicUrl = `ws://localhost:${port}`,
  agent: wantedAgent,
  agentBin,
  model: wantedModel,
  precheck: withPrecheck = true,
  maxFixes = 2,
  checkFingerprint = true,
  olderBuilds = OLDER_STUDIO_BUILDS,
  log = () => {},
}: StartOptions = {}) {
  const agent = findAgent(wantedAgent, agentBin);
  const harness: Harness = HARNESSES[agent.name];
  const model = wantedModel ?? (agent.name === 'opencode' && process.env.MISTRAL_API_KEY ? 'mistral/zai-glm-5-3-flash' : undefined);
  if (model?.startsWith('mistral/') && agent.name === 'opencode' && !process.env.MISTRAL_API_KEY) throw new HostError('invalid', 'model is mistral/* but MISTRAL_API_KEY is not set');

  const listeners = new Set<(e: RunningEvent) => void>();
  const emit = (e: RunningEvent) => {
    for (const fn of listeners) fn(e);
  };

  // One folder, or the projects in `home`, starting with the active one.
  const projects = only ? null : openProjects(resolve(home));
  const nativeManifest = nativeModulesOf(olderBuilds);
  const engine = createEngine({ target: reactNative });
  const prepare = (dir: string) => prepareProject(dir, STUDIO_FINGERPRINT, nativeManifest, log, engine);
  const firstDir = only ? resolve(only) : projects!.active().dir;
  await prepare(firstDir);

  let build: NonNullable<ChatOptions['build']> | null = null;
  if (withPrecheck) {
    const t = Date.now();
    log('preparing pre-check bundle (first time ~10 s)…');
    await engine.prepare();
    log(`pre-checks ready in ${Date.now() - t} ms`);
    build = (dir) => engine.build({ dir, nativeManifest: host.config.nativeManifest ?? {} });
  }

  const host: Host = await createHost({
    dir: firstDir,
    ...(projects && { project: projects.active().id, devicesFile: projects.devicesFile }),
    port,
    bind,
    publicUrl,
    checkFingerprint,
    olderBuilds,
    engine,
    log,
  }).catch((e: Error & { code?: string }) => {
    if (e.code === 'EADDRINUSE') throw new HostError('invalid', `port ${port} is already in use (another shapeshift serve running?)`);
    throw e;
  });
  host.on((event) => emit(event.t === 'phone' ? { type: 'phones' } : { type: 'device', event }));
  host.deletedProjects = projects?.deleted() ?? [];

  if (harness.experimental) log(`${harness.title} is an experimental harness: it hasn't been tested with a real model yet.`);
  log(`starting ${harness.title} (${agent.bin})…`);

  // The agent and the chat bridge work in one project: a switch replaces both.
  let backend: AgentBackend | null = null;
  let chat: Chat | null = null; // null: no agent runs, because a switch is going on or it didn't start
  let switching = false;
  let closed = false;
  async function startAgent(dir: string) {
    const started = await createBackend(agent.name, { bin: agent.bin, model, project: dir, log });
    if (closed) {
      await started.close?.();
      throw new Error('the host was closed');
    }
    backend = started;
    chat = createChat({ host, backend, build, maxFixes, log });
    chat.attach();
    const project = host.project;
    chat.on((event) => {
      emit({ type: 'chat', project, event });
      if (event.type === 'turn-end' || event.type === 'rolled-back' || (event.type === 'status' && event.phase === 'reset')) emit({ type: 'history', project });
    });
  }
  async function stopAgent() {
    const old = backend;
    chat = backend = null;
    await old?.close?.();
  }
  try {
    await startAgent(firstDir);
  } catch (e) {
    await host.close();
    throw new HostError('agent-failed', `${harness.title} didn't start: ${(e as Error).message ?? e}\n  install: ${harness.install}`);
  }

  // --project: one folder, always open.
  const single: Project = { id: host.project, name: basename(firstDir), dir: firstDir, createdAt: Date.now(), openedAt: Date.now() };
  const list = (): readonly Project[] => projects?.list() ?? [single];
  const theProjects = () => {
    if (!projects) throw new HostError('invalid', 'this host serves one project (--project)');
    return projects;
  };
  const theChat = () => {
    if (!chat) throw new HostError(switching ? 'busy' : 'agent-failed', switching ? 'switching to another project; wait a moment' : `${harness.title} isn't running; restart shapeshift`);
    return chat;
  };
  const byId = (id: string): Project => {
    const p = list().find((x) => x.id === id);
    if (!p) throw new HostError('not-found', `no project ${id}`);
    return p;
  };
  const refuseWhileBusy = () => {
    if (switching) throw new HostError('busy', 'already switching, wait a moment');
    if (host.busy) throw new HostError('busy', 'the agent is working; wait for the turn to end (or stop it on the phone) and try again');
  };

  const running = {
    /** The coding agent: its name, and the model when one was chosen. */
    get agent(): { title: string; model: AgentModel | undefined } {
      return { title: harness.title, model: backend?.model };
    },
    get port() {
      return host.port;
    },
    /** The folder of the project being served. */
    get dir() {
      return host.dir;
    },
    status: () => ({ active: host.project, busy: host.busy || switching, phones: host.connected().length }),

    /** In the order they were made. */
    projects: (): ProjectInfo[] => list().map((p) => ({ ...p, changedAt: changedAt(p.dir) ?? p.createdAt })),

    /** A project by its number in projects() (from 1), id or name (ignoring case). */
    findProject(ref: string): Project {
      try {
        return theProjects().find(ref);
      } catch (e) {
        throw e instanceof HostError ? e : new HostError('not-found', (e as Error).message);
      }
    },

    /** A new, empty project, and serve it. */
    async createProject(name: string, switched?: (p: Project) => void): Promise<Project> {
      const all = theProjects();
      refuseWhileBusy(); // before there is a project that can't be opened
      const p = all.create(name);
      emit({ type: 'projects' });
      await running.openProject(p.id, () => switched?.(p));
      return p;
    },

    /**
     * Serve another project: the phones get its plugins, checkpoints, chat and data, and the agent
     * restarts in it. `switched` is called once the phones have it, before the agent runs. When the
     * agent didn't start (agent-failed), opening the project again tries once more.
     */
    async openProject(id: string, switched?: () => void) {
      const p = byId(id);
      // Already showing it: nothing to do (and nothing to refuse). During a switch, refuse: the
      // project it shows is the one it is leaving.
      if (id === host.project && chat && !switching) return;
      refuseWhileBusy();
      switching = true;
      try {
        try {
          await prepare(p.dir);
          chat?.detach();
          host.switchProject({ dir: p.dir, project: id });
        } catch (e) {
          chat?.attach(); // still in the old project
          throw new HostError('invalid', 'switch failed: ' + (e as Error).message);
        }
        theProjects().activate(id);
        host.broadcast({ t: 'chat', type: 'status', phase: 'project', text: p.name });
        emit({ type: 'project', id });
        switched?.();
        try {
          await stopAgent();
          log(`starting ${harness.title} in "${p.name}"…`);
          await startAgent(p.dir);
        } catch (e) {
          throw new HostError('agent-failed', `${harness.title} didn't start: ${(e as Error).message ?? e}; the phone's messages go nowhere until it does (restart shapeshift)`);
        }
      } finally {
        switching = false;
      }
    },

    renameProject(id: string, name: string): Project {
      const p = byId(id);
      if (!name.trim()) throw new HostError('invalid', 'give the project a name');
      const renamed = theProjects().rename(p.id, name);
      emit({ type: 'projects' });
      return renamed;
    },

    /**
     * Delete a project: its folder here, and its app data on the phones (those not connected now
     * delete it when they connect). When it's the one being served, the host first switches to the
     * one opened last before it, or to a new one if there is no other; `switched` says which.
     */
    async deleteProject(id: string, switched?: (p: Project) => void) {
      const all = theProjects();
      const p = byId(id);
      if (!all.canDelete(p)) throw new HostError('invalid', `"${p.name}" is in a folder of its own (${p.dir}); delete it yourself`);
      if (switching) refuseWhileBusy(); // the agent of the previous project may still be stopping in it
      let noAgent: unknown;
      if (id === host.project) {
        refuseWhileBusy();
        const next = all.list().filter((x) => x !== p).sort((a, b) => b.openedAt - a.openedAt)[0] ?? all.create('My app');
        await running.openProject(next.id, () => switched?.(next)).catch((e) => {
          if (host.project === id) throw e;
          noAgent = e; // the switch itself went well, so the project can go
        });
      }
      await all.delete(id);
      host.deletedProjects = all.deleted();
      host.broadcast({ t: 'projects-deleted', ids: [id] });
      emit({ type: 'projects' });
      if (noAgent) throw noAgent;
    },

    /** The checkpoints of any project, oldest first; `current` is the one its app is on. */
    history(id: string): Omit<History, 't'> {
      const { checkpoints, current, undo } = id === host.project ? host.history() : readHistory(byId(id).dir);
      return { checkpoints, current, undo };
    },

    /** Open a project at one of its checkpoints (an id from history(), or ROOT, the empty app). Undo goes back. */
    async goTo(id: string, checkpoint: string) {
      if (checkpoint !== ROOT && !running.history(id).checkpoints.some((c) => c.id === checkpoint)) throw new HostError('not-found', 'That checkpoint no longer exists.');
      if (id !== host.project || !chat) await running.openProject(id);
      if (running.history(id).current !== checkpoint) await theChat().goTo(checkpoint);
    },

    /** Start the open project from scratch; undo brings it back. */
    reset(): { commit: string } {
      const done = host.busy ? null : theChat().reset();
      if (!done) throw new HostError('busy', 'The agent is still working; reset when it is done.');
      return done;
    },
    /**
     * Put the Studio's own UI back from the seed the host ships: a checkpoint like any other, so
     * undo brings the version that was there back. For a Studio a change broke.
     */
    async restoreStudio(): Promise<{ commit: string }> {
      if (host.busy) throw new HostError('busy', 'The agent is still working; restore the Studio when it is done.');
      return host.restoreStudio();
    },
    /** Clear the open project's chat; the app stays. */
    clearChat() {
      if (host.busy || !theChat().clear()) throw new HostError('busy', 'The agent is still working; clear the chat when it is done.');
    },

    /** The paired phones, in the order they paired. Unpairing on the phone leaves it here: seenAt tells which are old. */
    phones: (): Phone[] => host.phones(),
    /** Forget a phone: it is cut off and has to pair again. */
    removePhone(id: string) {
      if (!host.removePhone(id)) throw new HostError('not-found', `no phone ${id}`);
    },
    /** A new pairing code: it works once, for five minutes. */
    pairing: () => host.pairing(),

    /** What phones may run with `/` in their chat (names of COMMANDS), and what runs it. */
    phoneCommands(names: string[], run: (deviceId: string, name: string, args: string, reply: (text: string) => void) => void) {
      host.commands = names;
      host.onCommand = run;
    },

    on(fn: (e: RunningEvent) => void) {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },

    async close() {
      closed = true;
      await Promise.allSettled([host.close(), backend?.close?.()]);
    },
  };
  return running;
}
