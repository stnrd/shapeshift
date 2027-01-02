// The plugin runtime's core: what a Shapeshift app needs
// to run its plugins, in the Studio and in an exported app alike. No Node APIs, so the same code
// runs on Node (tests) and Hermes (the phone).
//
//   ui service      ctx.ui.screen(name, C, { title, header }) / ctx.ui.add(slot, C, { order })
//                   entries are removed automatically when the registering plugin is disposed
//   navigation      the shell renders one route per registered screen (<ScreenHost>); plugins
//                   move between them with useNavigation().navigate(name, params) and useParams()
//   safe area       screens draw under the status bar unless they have a header; plugins pad
//                   by useSafeAreaInsets(), which the shell passes to <ScreenHost insets>
//   shell store     ctx.ui.store(key, initial): state owned by the shell, survives plugin swaps
//   React bridge    <Slot name/> uses useSyncExternalStore; each entry is wrapped in an
//                   error boundary so a broken plugin component cannot take down the shell
//   views           <ShapeshiftView name instance props actions/>: one generated component in a space the app
//                   gives it. Copies are apart: each has its own data and its own crash
//   app data        useData(key, { version, initial, migrate }): persistent, versioned (data.ts)
//
// The core has no loader: it doesn't evaluate code, roll back or talk to a host. The Studio adds
// the loader (loader.ts, joined in runtime.ts); an exported app imports its plugins statically
// and only needs this file. What the core needs from whoever loads the
// plugins comes in as CoreHooks.
//
// React, React Native and Cordis are passed in rather than imported, so plugins and the shell
// share the app's single copy of each.

import type { LoaderEvent } from '@shapeshift/protocol';
import type * as CordisModule from 'cordis';
import type { Context, Fiber } from 'cordis';
import type * as ReactModule from 'react';
import type { ComponentType, ReactNode } from 'react';
import { createData, isNewerDataError, type DataBackend, type DataOptions, type NewerDataError, type SetValue } from './data';
import { IDLE_HOST_STATE } from './host';

export type { DataBackend, DataOptions, SetValue } from './data';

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

export interface SlotEntry {
  id: number;
  slot: string;
  Component: ComponentType<any>;
  order: number;
  options: ScreenOptions;
  fiber: Fiber;
}

/** The space a view gets, in points. Without height or maxHeight it is as tall as its content. */
export interface ViewSize {
  width?: number;
  height?: number;
  maxHeight?: number;
}

/** What an app passes to <ShapeshiftView>. */
export interface ShapeshiftViewProps {
  /** The view to show: the name it was built with. */
  name: string;
  /**
   * Which copy this is, e.g. the id of the chat message. What the view saves is kept under it, so
   * the same id shows the same data again after a restart, and two views with one id share it.
   */
  instance: string;
  /** The data for the view: plain JSON values. */
  props?: Readonly<Record<string, unknown>>;
  /** What the view may do. It gets these, by name, as its `actions` prop. */
  actions?: Readonly<Record<string, (input?: any) => unknown>>;
  /** Content that doesn't fit is cut off. */
  size?: ViewSize;
  /** Shown while there is no such view, and instead of this copy when it crashes. */
  fallback?: ReactNode;
  onError?: (error: unknown) => void;
}

/** What the core asks of whoever loads the plugins (the Studio's loader, or an exported app). */
export interface CoreHooks {
  /** Events for the host: data-newer, nav-error, view-error and the data events. */
  emit(e: LoaderEvent): void;
  /** The name of the plugin a fiber belongs to (for useData's `by` and error reports). */
  pluginOf(fiber: Fiber): string | undefined;
  /** The running version of plugin `name`, if known. */
  hashOf(name: string): string | undefined;
  /** A plugin component threw while rendering. Its slot already shows the fallback. */
  onError(fiber: Fiber, error: unknown): void;
}

export interface CoreOptions {
  React: typeof ReactModule;
  /** react-native. Tests pass a stand-in with just the components they render. */
  ReactNative?: object | undefined;
  cordis: typeof CordisModule;
  storage?: DataBackend | undefined;
  hooks: CoreHooks;
}

export type Core = ReturnType<typeof createCore>;

export function createCore({ React, ReactNative, cordis, storage, hooks }: CoreOptions) {
  const { Context, Service } = cordis;
  const h = React.createElement;
  const data = createData({ backend: storage, emit: (e) => hooks.emit(e) });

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
  // Inside a view: what its data keys and shell state start with, so copies don't share them.
  const ViewContext = React.createContext('');

  interface BoundaryProps {
    fiber: Fiber;
    fallback: ReactNode;
    onError: (error: unknown) => void;
    /** After a crash: try again when this changes. */
    retry?: string;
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
        const name = hooks.pluginOf(this.props.fiber);
        hooks.emit({ type: 'data-newer', name, key: error.key, stored: error.stored, known: error.known });
        return;
      }
      this.props.onError(error);
    }
    override componentDidUpdate(prev: BoundaryProps) {
      if (this.state.error && prev.retry !== this.props.retry) this.setState({ error: null });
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
        h(SlotBoundary, { key: e.id, fallback, fiber: e.fiber, onError: (err) => hooks.onError(e.fiber, err) }, h(e.Component)),
      ),
    );
  }

  const viewScope = (name: string, instance: string) => `view/${encodeURIComponent(name)}/${encodeURIComponent(instance)}/`;

  /**
   * For the app: one copy of a view. A crash stays in this copy (it is reported, not rolled back) and
   * it tries again when it gets other props or a new version.
   */
  function ShapeshiftView({ name, instance, props, actions, size, fallback = null, onError }: ShapeshiftViewProps): ReactNode {
    const u = ui();
    // The newest only: while a new version loads, the old one is still registered.
    const entry = React.useSyncExternalStore(u.subscribe, () => u.snapshot('view:' + name)).at(-1);
    if (!entry) return fallback;
    const crashed = (error: unknown) => {
      const plugin = hooks.pluginOf(entry.fiber);
      hooks.emit({ type: 'view-error', name: plugin, hash: plugin ? hooks.hashOf(plugin) : undefined, view: name, instance, error: String((error as Error | null)?.message || error) });
      onError?.(error);
    };
    const view = h(
      ViewContext.Provider,
      { value: viewScope(name, instance) },
      h(
        SlotBoundary,
        { key: `${entry.id}/${instance}`, fallback, fiber: entry.fiber, onError: crashed, retry: JSON.stringify(props) ?? '' },
        h(entry.Component, { ...props, ...(actions && { actions }) }),
      ),
    );
    if (!size) return view;
    const View = ((ReactNative ?? {}) as Record<string, ComponentType<any> | undefined>).View ?? 'View';
    return h(View, { style: { ...size, overflow: 'hidden' } }, view);
  }

  /** For the app: delete what one copy of a view saved, e.g. when its message is deleted. Call it when the copy isn't shown. */
  async function forgetView(name: string, instance: string) {
    const scope = viewScope(name, instance);
    for (const key of [...ui().stores.keys()]) if (key.startsWith(scope)) ui().stores.delete(key);
    await data.removeKeys(scope);
  }

  function useShellState<T>(key: string, initial: T): [T, SetValue<T>] {
    const store = ui().store(React.useContext(ViewContext) + key, initial);
    const value = React.useSyncExternalStore(store.subscribe, store.get);
    return [value, store.set];
  }

  // Persistent, versioned user data. Throws NewerDataError (caught by SlotBoundary -> notice) when
  // the stored data is newer than this plugin, and a plain error when the migration config or a
  // migration step is wrong (a normal render error: the agent gets it and fixes it).
  function useData<T>(key: string, options?: DataOptions<T>): [T, SetValue<T>] {
    const fiber = React.useContext(PluginFiberContext);
    const handle = data.open(React.useContext(ViewContext) + key, options, fiber ? (hooks.pluginOf(fiber) ?? null) : null);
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
            const plugin = fiber ? hooks.pluginOf(fiber) : undefined;
            hooks.emit({
              type: 'nav-error',
              name: plugin,
              hash: plugin ? hooks.hashOf(plugin) : undefined,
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
   * For the shell: gives everything inside it the phone's insets, so a plugin component outside a
   * screen (a slot the shell draws over the app, like the Studio's chrome) reads them too. A screen
   * still sets its own (<ScreenHost insets>), because a header takes the top inset away.
   */
  function InsetsProvider({ insets, children }: { insets: Insets; children?: ReactNode }): ReactNode {
    const { top, right, bottom, left } = insets;
    const edges = React.useMemo(() => ({ top, right, bottom, left }), [top, right, bottom, left]);
    return h(InsetsContext.Provider, { value: edges }, children);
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

  // What a plugin gets from `import … from '@shapeshift/runtime'`.
  // The same names an exported app's plugin-api.ts has. useHost answers the idle state here: the
  // Studio replaces it (extraApi) with the real link to the computer.
  const pluginApi = { Slot, useShellState, useData, useHost: () => IDLE_HOST_STATE, useNavigation, useParams, useSafeAreaInsets };

  /** Forget the shell state plugins kept (ctx.ui.store / useShellState). */
  function clearShellState() {
    ui().stores.clear();
  }

  return { root, Slot, ShapeshiftView, forgetView, ScreenHost, InsetsProvider, screens: () => ui().screens(), useScreens, useShellState, useData, useNavigation, useParams, useSafeAreaInsets, data, pluginApi, clearShellState };
}
