// The plugin runtime the Studio uses: the core (core.ts: slots, navigation, useData) plus the
// loader (loader.ts: code from the host, rollback). An exported app uses the core alone.
//
// The plugins the Studio itself draws with (the Studio's own chrome, an empty app) are plugins like
// any other: they live in the project's `plugins/` folder and load through the loader. Only the
// protocol says which one is the Studio (STUDIO_PLUGIN): it stays loaded when the app plugins are
// unloaded (reset, switching apps), so the phone is never without an interface.

import type * as CordisModule from 'cordis';
import type * as ReactModule from 'react';
import { bindCommands, IMAGE_MAX_COUNT, IMAGE_MAX_SIDE, IMAGE_TYPES, isStudioPlugin, matchCommands, olderSide, parseCommand, parsePairLink, PROTOCOL, ROOT, summarize } from '@shapeshift/protocol';
import { createCore } from './core';
import type { DataBackend } from './data';
import { createLoader, type Loader } from './loader';

export type { ShapeshiftViewProps, ViewSize, CoreHooks, Insets, Navigation, Params, ScreenInfo, ScreenOptions, ShellStore, UiService } from './core';
export type { HostService, HostState } from './host';
export type { Loader } from './loader';

/**
 * What plugins get from `import … from '@shapeshift/runtime'` besides the React API: the values of
 * @shapeshift/protocol they may need (the empty app's id, the image limits, the command list, the
 * pairing link). Plain functions and constants; no state and nothing of the link.
 */
const PROTOCOL_API = { ROOT, IMAGE_MAX_COUNT, IMAGE_MAX_SIDE, IMAGE_TYPES, PROTOCOL, olderSide, parsePairLink, bindCommands, matchCommands, parseCommand, summarize };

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
  /**
   * More of the plugin API, for plugins that need something only this app has: the Studio gives
   * plugins `useHost()` this way. Merged over the rest, so it can replace a name too.
   */
  extraApi?: object;
}

export type Runtime = ReturnType<typeof createRuntime>;

export function createRuntime({ React, jsxRuntime, ReactNative, cordis, native = {}, storage, extraApi }: RuntimeOptions) {
  // The core calls these only after createRuntime has returned (on render, load or data events).
  let loader!: Loader;
  const core = createCore({
    React,
    ReactNative,
    cordis,
    storage,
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
  const pluginApi = { ...core.pluginApi, ...PROTOCOL_API, ...extraApi };
  loader = createLoader({ root: core.root, data: core.data, pluginApi, modules });
  const { data } = core;

  /**
   * Back to an empty phone without restarting the app: unload every plugin of the app, forget the
   * last good versions, the shell state plugins kept and all app data (also in the storage backend).
   * The Studio's own plugin stays loaded: it draws the phone, whichever project it shows.
   */
  async function reset() {
    for (const name of [...loader.current.keys()]) {
      if (isStudioPlugin(name)) continue;
      await loader.unload(name);
    }
    loader.lastGood.clear();
    loader.events.length = 0;
    delete loader.pendingRollback;
    core.clearShellState();
    await data.clear();
  }

  /**
   * Switch to another app (host project): unload every plugin of the old one, forget the last good
   * versions and the shell state, and read and write that app's data from now on. Its data is kept,
   * like the data of the app switched away from. The Studio stays loaded across the switch (the host
   * sends its own @studio with the new project; until then the one that is loaded keeps drawing).
   */
  async function switchApp(project: string) {
    await data.ready;
    if (data.scope === project) return;
    for (const name of [...loader.current.keys()]) {
      if (isStudioPlugin(name)) continue;
      await loader.unload(name);
    }
    loader.lastGood.clear();
    delete loader.pendingRollback;
    core.clearShellState();
    data.setScope(project);
  }

  /** Delete the data of another app: its project was deleted on the host. */
  const deleteApp = (project: string) => data.removeScope(project);

  const { root, Slot, ShapeshiftView, forgetView, ScreenHost, InsetsProvider, screens, useScreens, useShellState, useData, useNavigation, useParams, useSafeAreaInsets } = core;
  return { root, loader, Slot, ShapeshiftView, forgetView, ScreenHost, InsetsProvider, screens, useScreens, useShellState, useData, useNavigation, useParams, useSafeAreaInsets, data, reset, switchApp, deleteApp };
}
