// The plugin runtime the Studio uses: the core (core.ts: slots, navigation, useData) plus the
// loader (loader.ts: code from the host, rollback). An exported app uses the core alone.

import type * as CordisModule from 'cordis';
import type * as ReactModule from 'react';
import { createCore } from './core';
import type { DataBackend } from './data';
import type { StudioLink } from './link';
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
}

export type Runtime = ReturnType<typeof createRuntime>;

export function createRuntime({ React, jsxRuntime, ReactNative, cordis, native = {}, storage, link }: RuntimeOptions) {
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
  loader = createLoader({ root: core.root, data: core.data, pluginApi: core.pluginApi, modules });
  const { data } = core;

  /**
   * Back to an empty phone without restarting the app: unload every plugin, forget the last good
   * versions, the shell state plugins kept and all app data (also in the storage backend).
   */
  async function reset() {
    for (const name of [...loader.current.keys()]) await loader.unload(name);
    loader.lastGood.clear();
    loader.events.length = 0;
    delete loader.pendingRollback;
    core.clearShellState();
    await data.clear();
  }

  /**
   * Switch to another app (host project): unload every plugin, forget the last good versions and
   * the shell state, and read and write that app's data from now on. Its data is kept, like the
   * data of the app switched away from.
   */
  async function switchApp(project: string) {
    await data.ready;
    if (data.scope === project) return;
    for (const name of [...loader.current.keys()]) await loader.unload(name);
    loader.lastGood.clear();
    delete loader.pendingRollback;
    core.clearShellState();
    data.setScope(project);
  }

  /** Delete the data of another app: its project was deleted on the host. */
  const deleteApp = (project: string) => data.removeScope(project);

  const { root, Slot, AppProvider, AppView, ScreenHost, InsetsProvider, screens, useScreens, useShellState, useData, useNavigation, useParams, useSafeAreaInsets } = core;
  return { root, loader, Slot, AppProvider, AppView, ScreenHost, InsetsProvider, screens, useScreens, useShellState, useData, useNavigation, useParams, useSafeAreaInsets, data, reset, switchApp, deleteApp };
}
