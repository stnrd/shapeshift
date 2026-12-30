// What plugins get from `import … from '@shapeshift/runtime'` in an exported app. In the Studio
// the loader hands each plugin the API of the running runtime through require(); an exported app
// bundles its plugins with Metro, which maps '@shapeshift/runtime' to this file
// (apps/studio/metro.config.js). The export shell binds it to its core once, at startup, before
// any plugin renders.
//
// An exported app has no host: useHost() answers the idle state (see ./host).
import type { ReactNode } from 'react';
import type { Core, Insets, Navigation, Params } from './core';
import type { DataOptions, SetValue } from './data';
import { IDLE_HOST_STATE, type HostState } from './host';

export type { Insets, Navigation, Params, ScreenOptions } from './core';
export type { DataOptions, SetValue } from './data';
export type { HostService, HostState } from './host';

let core: Core | null = null;

/** Called once by the export shell, with the core its plugins run in. */
export function bindPluginApi(c: Core) {
  core = c;
}

const bound = (): Core => {
  if (!core) throw new Error('@shapeshift/runtime: the plugin API is used before the app bound it to its runtime');
  return core;
};

export function Slot(props: { name: string; fallback?: ReactNode }): ReactNode {
  return bound().Slot(props);
}
export function useShellState<T>(key: string, initial: T): [T, SetValue<T>] {
  return bound().useShellState(key, initial);
}
export function useData<T>(key: string, options?: DataOptions<T>): [T, SetValue<T>] {
  return bound().useData(key, options);
}
export function useNavigation(): Navigation {
  return bound().useNavigation();
}
export function useParams(): Params {
  return bound().useParams();
}
export function useSafeAreaInsets(): Insets {
  return bound().useSafeAreaInsets();
}
/**
 * The device link. An exported app has none (it runs on the phone without a computer), so this
 * answers with the idle state and never throws: a plugin that also runs in the Studio keeps working.
 */
export function useHost(): HostState {
  return IDLE_HOST_STATE;
}
