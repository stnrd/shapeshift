// The Studio's plugin loader: evaluates the code the host sends (new Function), starts it in the
// Cordis root, keeps the last version that worked and rolls back to it when a version crashes.
// Not part of an exported app, which imports its plugins statically.
//
//   load(name, code)   eval -> ctx.plugin -> dispose the previous version
//   commit(name)       the version rendered fine: remember it as the last good one
//   reportError        a render error from a slot (CoreHooks.onError): roll back that plugin

import type { LoaderEvent } from '@shapeshift/protocol';
import type { Context, Fiber } from 'cordis';
import type { Data } from './data';

type PluginFiber = Fiber & PromiseLike<Fiber>;

export interface Loader {
  current: Map<string, { fiber: PluginFiber; code: string; hash: string }>;
  lastGood: Map<string, { code: string; hash: string }>;
  /** Fiber uid -> plugin name (ctx.plugin() returns a wrapper; uid is the stable key). */
  byFiber: Map<number | null, string>;
  events: LoaderEvent[];
  /** Set by the device client to forward events to the host. */
  onEvent: ((e: LoaderEvent) => void) | null;
  pendingRollback?: Promise<void>;
  emit(e: LoaderEvent): void;
  evaluate(code: string): unknown;
  load(name: string, code: string, hash?: string, options?: { silent?: boolean }): Promise<{ ok: true; fiber: PluginFiber } | { ok: false; error: unknown }>;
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
  const loading = new Map<number | null, { name: string; hash: string; crashed: boolean; silent: boolean }>();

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
    async load(name, code, hash = String(code.length), { silent = false } = {}) {
      await data.ready;
      const prev = this.current.get(name);
      let fiber: PluginFiber | undefined;
      const starting = { name, hash, crashed: false, silent };
      try {
        const plugin = this.evaluate(code);
        fiber = root.plugin(plugin as any);
        loading.set(fiber.uid, starting);
        await fiber;
      } catch (error) {
        if (fiber) await fiber.dispose();
        if (!silent) this.emit({ type: 'load-failed', name, hash, error: String(error) });
        return { ok: false, error };
      } finally {
        if (fiber) loading.delete(fiber.uid);
      }
      if (starting.crashed) {
        // Already reported as a render-error; the previous version (still loaded) stays.
        await fiber.dispose();
        return { ok: false, error: new Error(`plugin "${name}" crashed on its first render`) };
      }
      this.byFiber.set(fiber.uid, name);
      this.current.set(name, { fiber, code, hash });
      if (prev) {
        this.byFiber.delete(prev.fiber.uid);
        await prev.fiber.dispose();
      }
      if (!silent) this.emit({ type: 'loaded', name, hash });
      return { ok: true, fiber };
    },

    // Called once the new version has rendered without errors (the "health check").
    commit(name) {
      const cur = this.current.get(name);
      if (cur) this.lastGood.set(name, { code: cur.code, hash: cur.hash });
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
        if (!starting.crashed && !starting.silent) this.emit({ type: 'render-error', name: starting.name, hash: starting.hash, error: message });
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
      await this.load(name, good.code, good.hash);
      this.emit({ type: 'rolled-back', name, hash: good.hash });
    },
  };

  return loader;
}
