// The Studio's plugin loader: evaluates the code the host sends (new Function), starts it in the
// Cordis root, keeps the last version that worked and rolls back to it when a version crashes.
// Not part of an exported app, which imports its plugins statically.
//
//   load(name, code)   eval -> ctx.plugin -> dispose the previous version
//   register(name, p)  start a plugin object the binary already has (the Studio's own chrome)
//   commit(name)       the version rendered fine: remember it as the last good one
//   reportError        a render error from a slot (CoreHooks.onError): roll back that plugin

import type { LoaderEvent } from '@shapeshift/protocol';
import type { Context, Fiber } from 'cordis';
import type { Data } from './data';

type PluginFiber = Fiber & PromiseLike<Fiber>;

/** The hash a version the binary carries has, so callers can tell it from one the host sent. */
export const BUILTIN_HASH = 'builtin';

/** A version of a plugin: code the host sent, or (built-in) the object the binary already has. */
export interface LoadedVersion {
  code: string;
  hash: string;
  /** Built-in plugins are started from this object instead of from `code`. */
  plugin?: unknown;
}

export interface Loader {
  current: Map<string, { fiber: PluginFiber } & LoadedVersion>;
  lastGood: Map<string, LoadedVersion>;
  /** Fiber uid -> plugin name (ctx.plugin() returns a wrapper; uid is the stable key). */
  byFiber: Map<number | null, string>;
  events: LoaderEvent[];
  /** Set by the device client to forward events to the host. */
  onEvent: ((e: LoaderEvent) => void) | null;
  pendingRollback?: Promise<void>;
  emit(e: LoaderEvent): void;
  evaluate(code: string): unknown;
  load(name: string, code: string, hash?: string): Promise<{ ok: true; fiber: PluginFiber } | { ok: false; error: unknown }>;
  /** Start `plugin` (an object the binary has) as plugin `name`, and remember it as the last good one. */
  register(name: string, plugin: unknown, hash?: string): Promise<{ ok: true; fiber: PluginFiber } | { ok: false; error: unknown }>;
  commit(name: string): void;
  unload(name: string): Promise<void>;
  reportError(fiber: Fiber | null, error: unknown): void;
  rollback(name: string): Promise<void>;
}

export interface LoaderOptions {
  root: Context;
  data: Data;
  /** What a plugin gets from `import … from '@shapeshift/runtime'`. */
  pluginApi: object;
  /** Everything else a plugin may require(), by module name. */
  modules: Record<string, unknown>;
}

export function createLoader({ root, data, pluginApi, modules }: LoaderOptions): Loader {
  const requireShared = (id: string): unknown => {
    if (id === '@shapeshift/runtime') return pluginApi;
    if (id in modules) return modules[id];
    throw new Error(`module "${id}" is not available in this Studio build`);
  };

  // A new version renders while load() still awaits its fiber (the screen it registers updates a
  // useSyncExternalStore, which React flushes in a microtask). A crash then belongs to that version:
  // fiber uid -> { name, hash, crashed } until load() has settled.
  const loading = new Map<number | null, { name: string; hash: string; crashed: boolean }>();

  const loader: Loader = {
    current: new Map(),
    lastGood: new Map(),
    byFiber: new Map(),
    events: [],
    onEvent: null,

    emit(e) {
      this.events.push(e);
      if (this.onEvent) this.onEvent(e);
    },

    evaluate(code) {
      const module: { exports: { default?: unknown } } = { exports: {} };
      new Function('module', 'exports', 'require', code)(module, module.exports, requireShared);
      return module.exports.default || module.exports;
    },

    // Load (or replace) plugin `name`. New version starts first, then the old one is disposed.
    async load(name, code, hash = String(code.length)) {
      let plugin: unknown;
      try {
        plugin = this.evaluate(code);
      } catch (error) {
        this.emit({ type: 'load-failed', name, hash, error: String(error) });
        return { ok: false, error };
      }
      return start(name, { code, hash }, plugin);
    },

    // A plugin the binary has (the Studio's own chrome): started like any other, and its own
    // rollback target, so a crashing version sent by the host brings the built-in one back.
    async register(name, plugin, hash = BUILTIN_HASH) {
      const result = await start(name, { code: '', hash, plugin }, plugin);
      if (result.ok) this.lastGood.set(name, { code: '', hash, plugin });
      return result;
    },

    // Called once the new version has rendered without errors (the "health check").
    commit(name) {
      const cur = this.current.get(name);
      if (cur) this.lastGood.set(name, { code: cur.code, hash: cur.hash, ...(cur.plugin ? { plugin: cur.plugin } : {}) });
    },

    async unload(name) {
      const cur = this.current.get(name);
      if (!cur) return;
      this.current.delete(name);
      this.byFiber.delete(cur.fiber.uid);
      await cur.fiber.dispose();
    },

    reportError(fiber, error) {
      const message = String((error as Error | null)?.message || error);
      const starting = fiber ? loading.get(fiber.uid) : undefined;
      if (starting) {
        // load() hasn't finished: it drops this version itself once it has.
        if (!starting.crashed) this.emit({ type: 'render-error', name: starting.name, hash: starting.hash, error: message });
        starting.crashed = true;
        return;
      }
      const name = fiber ? this.byFiber.get(fiber.uid) : undefined;
      this.emit({ type: 'render-error', name, hash: name ? this.current.get(name)?.hash : undefined, error: message });
      if (name) this.pendingRollback = this.rollback(name);
    },

    async rollback(name) {
      const good = this.lastGood.get(name);
      if (!good) {
        await this.unload(name);
        this.emit({ type: 'unloaded', name });
        return;
      }
      if (this.current.get(name)?.hash === good.hash) return;
      if (good.plugin) await this.register(name, good.plugin, good.hash);
      else await this.load(name, good.code, good.hash);
      this.emit({ type: 'rolled-back', name, hash: good.hash });
    },
  };

  // Start a version of plugin `name`: from the code the host sent, or from an object the binary has.
  async function start(name: string, version: LoadedVersion, plugin: unknown) {
    const { hash } = version;
    await data.ready;
    const prev = loader.current.get(name);
    let fiber: PluginFiber | undefined;
    const starting = { name, hash, crashed: false };
    try {
      fiber = root.plugin(plugin as any);
      loading.set(fiber.uid, starting);
      await fiber;
    } catch (error) {
      if (fiber) await fiber.dispose();
      loader.emit({ type: 'load-failed', name, hash, error: String(error) });
      return { ok: false as const, error };
    } finally {
      if (fiber) loading.delete(fiber.uid);
    }
    if (starting.crashed) {
      // Already reported as a render-error; the previous version (still loaded) stays.
      await fiber.dispose();
      return { ok: false as const, error: new Error(`plugin "${name}" crashed on its first render`) };
    }
    loader.byFiber.set(fiber.uid, name);
    loader.current.set(name, { fiber, ...version });
    if (prev) {
      loader.byFiber.delete(prev.fiber.uid);
      await prev.fiber.dispose();
    }
    loader.emit({ type: 'loaded', name, hash });
    return { ok: true as const, fiber };
  }

  return loader;
}
