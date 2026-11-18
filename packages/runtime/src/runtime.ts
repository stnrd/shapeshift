// The plugin runtime on the phone (working-document §6, items 3, 7, 8, 12). No Node APIs, so the
// same code runs on Node (tests) and Hermes (the Studio).
//
//   ui service      ctx.ui.screen(name, C, { title, header }) / ctx.ui.add(slot, C, { order })
//                   entries are removed automatically when the registering plugin is disposed
//   navigation      the shell renders one route per registered screen (<ScreenHost>); plugins
//                   move between them with useNavigation().navigate(name, params) and useParams()
//   safe area       screens draw under the status bar unless they have a header; plugins pad
//                   by useSafeAreaInsets(), which the shell passes to <ScreenHost insets>
//   shell store     ctx.ui.store(key, initial): state owned by the shell, survives plugin swaps
//   loader          load(name, code): eval -> ctx.plugin -> dispose previous version
//                   keeps the last version that worked and rolls back to it on failure
//   React bridge    <Slot name/> uses useSyncExternalStore; each entry is wrapped in an
//                   error boundary so a broken plugin component cannot take down the shell
//   app data        useData(key, { version, initial, migrate }): persistent, versioned (data.ts)
//
// React, React Native and Cordis are passed in rather than imported, so plugins and the Studio
// share the Studio's single copy of each.

import type { LoaderEvent } from '@shapeshift/protocol';
import type * as CordisModule from 'cordis';
import type { Context, Fiber } from 'cordis';
import type * as ReactModule from 'react';
import type { ComponentType, ReactNode } from 'react';
import { createData, isNewerDataError, type DataBackend, type DataOptions, type NewerDataError, type SetValue } from './data';

type Unsubscribe = () => void;

export interface ShellStore<T> {
  get(): T;
  set: SetValue<T>;
  subscribe(fn: () => void): Unsubscribe;
}

export interface ScreenOptions {
  /** Shown in the header. Defaults to the screen name. */
  title?: string;
  /** Show the header with the back button. Defaults to false for 'home', true for other screens. */
  header?: boolean;
  /**
   * The screen's background colour (e.g. '#14161A'). The shell paints it in the header and picks
   * light or dark status bar text to match. Defaults to white.
   */
  background?: string;
}

export interface ScreenInfo {
  name: string;
  options: ScreenOptions;
}

/** The space the system takes at each edge of a screen (status bar, home indicator), in points. */
export interface Insets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

/** Plain values only: params travel through the navigator's state. */
export type Params = Readonly<Record<string, string | number | boolean | null>>;

/** What useNavigation() gives a plugin, and what the shell's navigator implements. */
export interface Navigation {
  /** Open screen `name` (registered with ctx.ui.screen). */
  navigate(name: string, params?: Params): void;
  /** Back to the previous screen (does nothing on the first one). */
  goBack(): void;
  canGoBack(): boolean;
}

/** The `ui` service plugins get as `ctx.ui`. */
export interface UiService {
  /** Register the component for a screen (the main screen is 'home'). Only the newest one shows. */
  screen(name: string, Component: ComponentType<any>, options?: ScreenOptions): () => void;
  /** Add a component to a slot. */
  add(slot: string, Component: ComponentType<any>, options?: { order?: number }): () => void;
  /** State owned by the shell: survives plugin hot swaps. */
  store<T>(key: string, initial: T): ShellStore<T>;
}

declare module 'cordis' {
  interface Context {
    ui: UiService;
  }
}

interface SlotEntry {
  id: number;
  slot: string;
  Component: ComponentType<any>;
  order: number;
  options: ScreenOptions;
  fiber: Fiber;
}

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
  load(name: string, code: string, hash?: string): Promise<{ ok: true; fiber: PluginFiber } | { ok: false; error: unknown }>;
  commit(name: string): void;
  unload(name: string): Promise<void>;
  reportError(fiber: Fiber | null, error: unknown): void;
  rollback(name: string): Promise<void>;
}

export interface RuntimeOptions {
  React: typeof ReactModule;
  /** react/jsx-runtime: what compiled plugin JSX calls. */
  jsxRuntime?: object;
  /** react-native. Tests pass a stand-in with just the components they render. */
  ReactNative?: object;
  cordis: typeof CordisModule;
  /**
   * Native modules in the Studio binary, by package name. Callers check theirs against
   * NATIVE_MODULES (`satisfies Record<NativeModuleId, unknown>`) so none is forgotten.
   */
  native?: Record<string, unknown>;
  storage?: DataBackend;
}

export type Runtime = ReturnType<typeof createRuntime>;

export function createRuntime({ React, jsxRuntime, ReactNative, cordis, native = {}, storage }: RuntimeOptions) {
  // What plugins may require() besides '@shapeshift/runtime' (the plugin API, see the loader).
  const modules: Record<string, unknown> = {
    ...native,
    react: React,
    cordis,
    ...(jsxRuntime ? { 'react/jsx-runtime': jsxRuntime } : {}),
    ...(ReactNative ? { 'react-native': ReactNative } : {}),
  };
  const { Context, Service } = cordis;
  const h = React.createElement;
  const data = createData({ backend: storage, emit: (e) => loader.emit(e) });

  class Ui extends Service implements UiService {
    slots = new Map<string, SlotEntry[]>();
    snapshots = new Map<string, readonly SlotEntry[]>(); // frozen, stable identity between changes
    listeners = new Set<() => void>();
    stores = new Map<string, ShellStore<any>>();
    nextId = 1;
    screenList: readonly ScreenInfo[] | null = null; // cached screens() snapshot

    constructor(ctx: Context) {
      super(ctx, 'ui');
    }

    subscribe = (listener: () => void): Unsubscribe => {
      this.listeners.add(listener);
      return () => {
        this.listeners.delete(listener);
      };
    };

    snapshot(slot: string): readonly SlotEntry[] {
      let list = this.snapshots.get(slot);
      if (!list) {
        list = Object.freeze((this.slots.get(slot) ?? []).slice().sort((a, b) => a.order - b.order || a.id - b.id));
        this.snapshots.set(slot, list);
      }
      return list;
    }

    changed(slot: string) {
      this.snapshots.delete(slot);
      if (slot.startsWith('screen:')) this.screenList = null;
      for (const l of [...this.listeners]) l();
    }

    // `this.ctx` is the *caller's* context (cordis tracks who calls a service),
    // so the effect below is owned by the plugin that registered the entry.
    add(slot: string, Component: ComponentType<any>, { order = 0, ...options }: { order?: number } & ScreenOptions = {}) {
      const entry: SlotEntry = { id: this.nextId++, slot, Component, order, options, fiber: this.ctx.fiber };
      return this.ctx.effect(() => {
        this.slots.set(slot, [...(this.slots.get(slot) ?? []), entry]);
        this.changed(slot);
        return () => {
          this.slots.set(slot, (this.slots.get(slot) ?? []).filter((e) => e !== entry));
          this.changed(slot);
        };
      }, `ui:${slot}`);
    }

    // A screen slot shows only its most recently registered entry. That lets the
    // loader start v2 before disposing v1 without rendering both or flashing a fallback.
    screen(name: string, Component: ComponentType<any>, options: ScreenOptions = {}) {
      return this.add('screen:' + name, Component, options);
    }

    hasScreen(name: string) {
      return (this.slots.get('screen:' + name) ?? []).length > 0;
    }

    // Registered screens sorted by name, each with the options of its visible (newest) entry.
    // Stable identity until a screen slot changes, so it can feed useSyncExternalStore.
    screens = (): readonly ScreenInfo[] => {
      if (!this.screenList) {
        const list: ScreenInfo[] = [];
        for (const slot of [...this.slots.keys()].sort()) {
          if (!slot.startsWith('screen:')) continue;
          const newest = this.snapshot(slot).at(-1);
          if (newest) list.push(Object.freeze({ name: slot.slice('screen:'.length), options: newest.options }));
        }
        this.screenList = Object.freeze(list);
      }
      return this.screenList;
    };

    store<T>(key: string, initial: T): ShellStore<T> {
      let store = this.stores.get(key) as ShellStore<T> | undefined;
      if (!store) {
        let value = initial;
        const subs = new Set<() => void>();
        store = {
          get: () => value,
          set: (next) => {
            value = typeof next === 'function' ? (next as (prev: T) => T)(value) : next;
            for (const s of [...subs]) s();
          },
          subscribe: (s) => {
            subs.add(s);
            return () => {
              subs.delete(s);
            };
          },
        };
        this.stores.set(key, store);
      }
      return store;
    }
  }

  const root = new Context();
  root.plugin(Ui);
  const ui = () => root.ui as Ui;

  // ---------------- React bridge ----------------

  // Which plugin is rendering (for useData's `by` field).
  const PluginFiberContext = React.createContext<Fiber | null>(null);

  interface BoundaryProps {
    fiber: Fiber;
    fallback: ReactNode;
    onError: (error: unknown) => void;
    children?: ReactNode;
  }

  class SlotBoundary extends React.Component<BoundaryProps, { error: unknown }> {
    override state = { error: null as unknown };
    static getDerivedStateFromError(error: unknown) {
      return { error };
    }
    override componentDidCatch(error: unknown) {
      // Data from a newer version is not a bug in this plugin: show the notice, don't roll back.
      if (isNewerDataError(error)) {
        const name = loader.byFiber.get(this.props.fiber.uid);
        loader.emit({ type: 'data-newer', name, key: error.key, stored: error.stored, known: error.known });
        return;
      }
      this.props.onError(error);
    }
    override render() {
      const { error } = this.state;
      if (isNewerDataError(error)) return h(DataNotice, { error, onRestored: () => this.setState({ error: null }) });
      return error ? this.props.fallback : h(PluginFiberContext.Provider, { value: this.props.fiber }, this.props.children);
    }
  }

  // Shell-owned notice shown instead of a plugin whose data is newer than the plugin (after a
  // code rollback). Uses the Studio's own components; plugins cannot render or fake it.
  function DataNotice({ error, onRestored }: { error: NewerDataError; onRestored: () => void }) {
    const RN = (ReactNative ?? {}) as Record<string, ComponentType<any> | undefined>;
    const View = RN.View ?? 'View';
    const Text = RN.Text ?? 'Text';
    const Pressable = RN.Pressable ?? 'Pressable';
    const canRestore = data.canRestore(error.key, error.known);
    return h(
      View,
      { testID: 'shapeshift-data-notice' },
      h(Text, null, 'This screen was rolled back, but its data was already saved by the newer version. Your data is kept and nothing was changed.'),
      canRestore
        ? h(
            Pressable,
            {
              testID: 'shapeshift-restore-data',
              onPress: () => {
                data.restore(error.key, error.known);
                onRestored();
              },
            },
            h(Text, null, 'Restore the data from before the update (changes made since then are kept as a backup)'),
          )
        : h(Text, null, 'Go forward again to the newer version to use this data.'),
    );
  }

  function Slot({ name, fallback = null }: { name: string; fallback?: ReactNode }): ReactNode {
    const u = ui();
    const entries = React.useSyncExternalStore(u.subscribe, () => u.snapshot(name));
    const shown = name.startsWith('screen:') ? entries.slice(-1) : entries;
    if (!shown.length) return fallback;
    return h(
      React.Fragment,
      null,
      shown.map((e) =>
        h(SlotBoundary, { key: e.id, fallback, fiber: e.fiber, onError: (err) => loader.reportError(e.fiber, err) }, h(e.Component)),
      ),
    );
  }

  function useShellState<T>(key: string, initial: T): [T, SetValue<T>] {
    const store = ui().store(key, initial);
    const value = React.useSyncExternalStore(store.subscribe, store.get);
    return [value, store.set];
  }

  // Persistent, versioned user data. Throws NewerDataError (caught by SlotBoundary -> notice) when
  // the stored data is newer than this plugin, and a plain error when the migration config or a
  // migration step is wrong (a normal render error: the agent gets it and fixes it).
  function useData<T>(key: string, options?: DataOptions<T>): [T, SetValue<T>] {
    const fiber = React.useContext(PluginFiberContext);
    const handle = data.open(key, options, fiber ? (loader.byFiber.get(fiber.uid) ?? null) : null);
    const value = React.useSyncExternalStore(handle.subscribe, handle.get);
    return [value, handle.set];
  }

  // ---------------- navigation ----------------
  // The shell owns the navigator (a native stack in the Studio) and renders each screen through
  // <ScreenHost name navigation params>. Plugins only see useNavigation() / useParams(), so they
  // don't depend on a navigation library and run unchanged without one (tests, pre-checks):
  // there navigate() is still validated, then does nothing.
  const EMPTY: Params = Object.freeze({});
  const NO_NAVIGATOR: Navigation = { navigate() {}, goBack() {}, canGoBack: () => false };
  const NavContext = React.createContext<{ impl: Navigation; params: Params } | null>(null);
  const NO_INSETS: Insets = Object.freeze({ top: 0, right: 0, bottom: 0, left: 0 });
  const InsetsContext = React.createContext<Insets>(NO_INSETS);

  function useNavigation(): Navigation {
    const nav = React.useContext(NavContext);
    const fiber = React.useContext(PluginFiberContext);
    const impl = nav ? nav.impl : NO_NAVIGATOR;
    return React.useMemo<Navigation>(
      () => ({
        navigate(name, params) {
          if (typeof name !== 'string' || !ui().hasScreen(name)) {
            const plugin = fiber ? loader.byFiber.get(fiber.uid) : undefined;
            loader.emit({
              type: 'nav-error',
              name: plugin,
              hash: plugin ? loader.current.get(plugin)?.hash : undefined,
              screen: String(name),
              error: `navigate(${JSON.stringify(name)}): no plugin registers that screen. Register it with ctx.ui.screen(${JSON.stringify(name)}, Component).`,
            });
            return;
          }
          impl.navigate(name, params ?? EMPTY);
        },
        goBack() {
          if (impl.canGoBack()) impl.goBack();
        },
        canGoBack: () => impl.canGoBack(),
      }),
      [impl, fiber],
    );
  }

  function useParams(): Params {
    return React.useContext(NavContext)?.params ?? EMPTY;
  }

  /** What the system covers at each edge of the current screen (top is 0 under a header). */
  function useSafeAreaInsets(): Insets {
    return React.useContext(InsetsContext);
  }

  /**
   * For the shell: renders screen `name` with the navigator's `navigation`, the route's params and
   * the screen's `insets` (what the status bar etc. cover of it; zero when left out).
   */
  function ScreenHost({ name, navigation, params, insets = NO_INSETS, fallback = null }: { name: string; navigation: Navigation; params?: Params | undefined; insets?: Insets; fallback?: ReactNode }): ReactNode {
    const value = React.useMemo(() => ({ impl: navigation, params: params ?? EMPTY }), [navigation, params]);
    const { top, right, bottom, left } = insets;
    const edges = React.useMemo(() => ({ top, right, bottom, left }), [top, right, bottom, left]);
    return h(NavContext.Provider, { value }, h(InsetsContext.Provider, { value: edges }, h(Slot, { name: 'screen:' + name, fallback })));
  }

  /** For the shell: the registered screens, re-rendering when one comes or goes. */
  function useScreens(): readonly ScreenInfo[] {
    const u = ui();
    return React.useSyncExternalStore(u.subscribe, u.screens);
  }

  // ---------------- loader ----------------

  // What a plugin gets from `import … from '@shapeshift/runtime'`.
  const pluginApi = { Slot, useShellState, useData, useNavigation, useParams, useSafeAreaInsets };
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
      await data.ready;
      const prev = this.current.get(name);
      let fiber: PluginFiber | undefined;
      const starting = { name, hash, crashed: false };
      try {
        const plugin = this.evaluate(code);
        fiber = root.plugin(plugin as any);
        loading.set(fiber.uid, starting);
        await fiber;
      } catch (error) {
        if (fiber) await fiber.dispose();
        this.emit({ type: 'load-failed', name, hash, error: String(error) });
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
      this.emit({ type: 'loaded', name, hash });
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
      await this.load(name, good.code, good.hash);
      this.emit({ type: 'rolled-back', name, hash: good.hash });
    },
  };

  /**
   * Back to an empty phone without restarting the app: unload every plugin, forget the last good
   * versions, the shell state plugins kept and all app data (also in the storage backend).
   */
  async function reset() {
    for (const name of [...loader.current.keys()]) await loader.unload(name);
    loader.lastGood.clear();
    loader.events.length = 0;
    delete loader.pendingRollback;
    ui().stores.clear();
    await data.clear();
  }

  /**
   * Switch to another app (host workspace): unload every plugin, forget the last good versions and
   * the shell state, and read and write that app's data from now on. Its data is kept, like the
   * data of the app switched away from.
   */
  async function switchApp(workspace: string) {
    await data.ready;
    if (data.scope === workspace) return;
    for (const name of [...loader.current.keys()]) await loader.unload(name);
    loader.lastGood.clear();
    delete loader.pendingRollback;
    ui().stores.clear();
    data.setScope(workspace);
  }

  return { root, loader, Slot, ScreenHost, screens: () => ui().screens(), useScreens, useShellState, useData, useNavigation, useParams, useSafeAreaInsets, data, reset, switchApp };
}
