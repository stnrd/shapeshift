// The plugin runtime the Studio uses: the core (core.ts: slots, navigation, useData) plus the
// loader (loader.ts: code from the host, rollback). An exported app uses the core alone.

import type * as CordisModule from 'cordis';
import type * as ReactModule from 'react';
import { bindCommands, IMAGE_MAX_COUNT, matchCommands, olderSide, parseCommand, PROTOCOL, ROOT, summarize } from '@shapeshift/protocol';
import { createCore } from './core';
import type { DataBackend } from './data';
import { createStubLink, type StudioLink } from './link';
import { createLoader, type Loader } from './loader';

export type { CoreHooks, Insets, Navigation, Params, ScreenInfo, ScreenOptions, ShellStore, UiService } from './core';
export type { Loader } from './loader';
export type { PickedImage, PickResult, PickSource, StudioLink, StudioLinkState, StudioPrefs } from './link';

export interface RuntimeOptions {
  React: typeof ReactModule;
  /** react/jsx-runtime: what compiled plugin JSX calls. */
  jsxRuntime?: object;
  /** react-native. Tests pass a stand-in with just the components they render. */
  ReactNative?: object;
  cordis: typeof CordisModule;
  /**
   * Native modules in the Studio binary, by package name. Callers check theirs against
   * NATIVE_MODULES of target-react-native (`satisfies Record<NativeModuleId, unknown>`) so none is forgotten.
   */
  native?: Record<string, unknown>;
  storage?: DataBackend;
  /** The device link the chrome gets as ctx.studio. Without one: the stub (pre-check, export). */
  link?: StudioLink;
  /**
   * The plugins the binary itself has, by name: the Studio's chrome. They are registered before any
   * code arrives (so the phone has a Studio to boot, pair and recover in), stay loaded through
   * reset() and an app switch, and are the version the loader rolls back to when a version the
   * host sends crashes.
   */
  builtin?: Record<string, object>;
}

export type Runtime = ReturnType<typeof createRuntime>;

/**
 * What plugins get besides the React API: the values of @shapeshift/protocol they may need (the
 * empty app's id, the image limits, the command list, the pairing link, a turn's summary). Plain
 * functions and constants: no state, and nothing of the link. The Studio's own chrome is a plugin
 * now, so it needs these as much as an app does.
 */
const PROTOCOL_API = { ROOT, IMAGE_MAX_COUNT, PROTOCOL, olderSide, bindCommands, matchCommands, parseCommand, summarize, createStubLink };

export function createRuntime({ React, jsxRuntime, ReactNative, cordis, native = {}, storage, link, builtin = {} }: RuntimeOptions) {
  // The core calls these only after createRuntime has returned (on render, load or data events).
  let loader!: Loader;
  const core = createCore({
    React,
    ReactNative,
    cordis,
    storage,
    link,
    hooks: {
      emit: (e) => loader.emit(e),
      pluginOf: (fiber) => loader.byFiber.get(fiber.uid),
      hashOf: (name) => loader.current.get(name)?.hash,
      onError: (fiber, error) => loader.reportError(fiber, error),
    },
  });
  // What plugins may require() besides '@shapeshift/runtime'.
  const modules: Record<string, unknown> = {
    ...native,
    react: React,
    cordis,
    ...(jsxRuntime ? { 'react/jsx-runtime': jsxRuntime } : {}),
    ...(ReactNative ? { 'react-native': ReactNative } : {}),
  };
  loader = createLoader({ root: core.root, data: core.data, pluginApi: { ...core.pluginApi, ...PROTOCOL_API }, modules });
  const { data } = core;

  /** The Studio's own plugins: started before any code arrives, and again after a reset. */
  const startBuiltin = () => Promise.all(Object.entries(builtin).map(([name, plugin]) => loader.register(name, plugin)));

  /** Start the built-in version of `name` again (the pill the fallback slot shows when it is gone). */
  async function restartBuiltin(name: string) {
    const plugin = builtin[name];
    if (!plugin) throw new Error(`no built-in plugin called "${name}"`);
    // Not unloaded first: register() starts the new version before disposing the old one, and the
    // slot only shows its fallback (the pill) while it has nothing, which would flash.
    await loader.register(name, plugin);
  }

  /**
   * Back to an empty phone without restarting the app: unload every plugin of the app, forget the
   * last good versions, the shell state plugins kept and all app data (also in the storage
   * backend). The Studio's own plugins come back: "start from scratch" means an empty app, not a
   * phone without a Studio.
   */
  async function reset() {
    for (const name of [...loader.current.keys()]) {
      if (name in builtin) continue;
      await loader.unload(name);
    }
    loader.lastGood.clear();
    loader.events.length = 0;
    delete loader.pendingRollback;
    core.clearShellState();
    await data.clear();
    await startBuiltin();
  }

  /**
   * Switch to another app (host project): unload every plugin, forget the last good versions and
   * the shell state, and read and write that app's data from now on. Its data is kept, like the
   * data of the app switched away from.
   */
  async function switchApp(project: string) {
    await data.ready;
    if (data.scope === project) return;
    for (const name of [...loader.current.keys()]) {
      if (name in builtin) continue;
      await loader.unload(name);
    }
    loader.lastGood.clear();
    delete loader.pendingRollback;
    core.clearShellState();
    data.setScope(project);
    await startBuiltin();
  }

  /** Delete the data of another app: its project was deleted on the host. */
  const deleteApp = (project: string) => data.removeScope(project);

  // Before anything else: the Studio is on screen before the first byte arrives from the host.
  let starting: Promise<unknown> | null = null;

  const { root, Slot, AppProvider, AppView, ScreenHost, InsetsProvider, screens, useScreens, useShellState, useData, useNavigation, useParams, useSafeAreaInsets } = core;
  return {
    root,
    loader,
    /** The core itself: the Studio binds the plugin API to it (bindPluginApi) for its own chrome. */
    core,
    Slot,
    AppProvider,
    AppView,
    ScreenHost,
    InsetsProvider,
    screens,
    useScreens,
    useShellState,
    useData,
    useNavigation,
    useParams,
    useSafeAreaInsets,
    data,
    /** Resolves once the binary's own plugins are running (they start with the runtime). */
    get builtinReady() {
      return (starting ??= startBuiltin());
    },
    restartBuiltin,
    reset,
    switchApp,
    deleteApp,
  };
}
