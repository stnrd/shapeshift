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
//   the app         <AppProvider render> holds the app's tree, <AppView/> renders it: the chrome
//                   (a plugin) puts the user's app where it wants it
//   the link        ctx.studio: the device link as a service, filled by the Studio (link.ts)
//   React bridge    <Slot name/> uses useSyncExternalStore; each entry is wrapped in an
//                   error boundary so a broken plugin component cannot take down the shell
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
import { createStubLink, type StudioLink } from './link';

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
    studio: StudioLink;
  }
}

/** The slots that show only their newest entry: a second entry would be a second thing, not more of one. */
export const CHROME = 'chrome';
const SINGLETON = new Set<string>([CHROME]);

export interface SlotEntry {
  id: number;
  slot: string;
  Component: ComponentType<any>;
  order: number;
  options: ScreenOptions;
  fiber: Fiber;
}

/** What the core asks of whoever loads the plugins (the Studio's loader, or an exported app). */
export interface CoreHooks {
  /** Events for the host: data-newer, nav-error and the data events. */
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
  /** The device link the chrome gets as ctx.studio. Without one: the stub (pre-check, export). */
  link?: StudioLink | undefined;
}

export type Core = ReturnType<typeof createCore>;

export function createCore({ React, ReactNative, cordis, storage, hooks, link = createStubLink() }: CoreOptions) {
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
  // Constructed, not `root.plugin(Ui)`: cordis applies a plugin in a microtask, and the shell's
  // first render is synchronous, so `root.ui` would still be undefined there (useScreens, Slot and
  // store all read it). `new` registers the service on ctx right away; a plugin can still add to it.
  new Ui(root);
  const ui = () => root.ui as Ui;

  // ---------------- the link ----------------
  // One service, delegating to the link the shell passed in (or to the stub). A class per core, so
  // the delegation closes over that core's link.
  const StudioService = class Studio extends Service implements StudioLink {
    constructor(ctx: Context) {
      super(ctx, 'studio');
    }
    defaultUrl = link.defaultUrl;
    state = () => link.state();
    subscribe = (fn: () => void) => link.subscribe(fn);
    chat = (text: string, images?: Parameters<StudioLink['chat']>[1]) => link.chat(text, images);
    answer = (id: string, value: Parameters<StudioLink['answer']>[1]) => link.answer(id, value);
    stop = () => link.stop();
    undo = () => link.undo();
    rollback = (to: string) => link.rollback(to);
    reset = () => link.reset();
    command = (name: string, args?: string) => link.command(name, args);
    pair = (url: string, token: string) => link.pair(url, token);
    startDemo = () => link.startDemo();
    consent = (allow: boolean) => link.consent(allow);
    unpair = () => link.unpair();
    pickImages = (source: Parameters<StudioLink['pickImages']>[0], max: number) => link.pickImages(source, max);
    prefs: StudioLink['prefs'] = link.prefs;
    onEvent = (fn: Parameters<StudioLink['onEvent']>[0]) => link.onEvent(fn);
    onSnapshot = (fn: Parameters<StudioLink['onSnapshot']>[0]) => link.onSnapshot(fn);
    opening = () => link.opening();
    setAppEmpty = (empty: boolean) => link.setAppEmpty(empty);
  };
  // Same reason as Ui above: the chrome's bind() reads ctx.studio on the first render.
  new StudioService(root);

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
        const name = hooks.pluginOf(this.props.fiber);
        hooks.emit({ type: 'data-newer', name, key: error.key, stored: error.stored, known: error.known });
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
    const shown = name.startsWith('screen:') || SINGLETON.has(name) ? entries.slice(-1) : entries;
    if (!shown.length) return fallback;
    return h(
      React.Fragment,
      null,
      shown.map((e) =>
        h(SlotBoundary, { key: e.id, fallback, fiber: e.fiber, onError: (err) => hooks.onError(e.fiber, err) }, h(e.Component)),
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
    const handle = data.open(key, options, fiber ? (hooks.pluginOf(fiber) ?? null) : null);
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

  // ---------------- the app inside the chrome ----------------
  // The navigator cannot live in this package (plugins must not depend on a navigation library), so
  // the shell hands the app's tree down as `render` and the chrome, a plugin, renders it with
  // <AppView/> wherever it wants it: full screen today, inside a bezel or beside the chat tomorrow.
  const AppContext = React.createContext<(() => ReactNode) | null>(null);

  /** For the shell: holds the app's tree, above the chrome slot. */
  function AppProvider({ render, children }: { render: () => ReactNode; children?: ReactNode }): ReactNode {
    return h(AppContext.Provider, { value: render }, children);
  }

  /**
   * The user's app, mounted by the chrome. Render it exactly once, and never through an inline
   * component: a new component type remounts the whole app tree (its navigation state included).
   */
  function AppView(): ReactNode {
    const render = React.useContext(AppContext);
    const RN = (ReactNative ?? {}) as Record<string, ComponentType<any> | undefined>;
    const View = RN.View ?? 'View';
    return render ? render() : h(View, { testID: 'shapeshift-app-view' });
  }

  // What a plugin gets from `import … from '@shapeshift/runtime'`.
  const pluginApi = { Slot, AppView, useShellState, useData, useNavigation, useParams, useSafeAreaInsets };

  /** Forget the shell state plugins kept (ctx.ui.store / useShellState). */
  function clearShellState() {
    ui().stores.clear();
  }

  return { root, Slot, AppProvider, AppView, ScreenHost, InsetsProvider, screens: () => ui().screens(), useScreens, useShellState, useData, useNavigation, useParams, useSafeAreaInsets, data, pluginApi, clearShellState };
}
