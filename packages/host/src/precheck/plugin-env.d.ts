// The Studio's plugin API, as plugins see it (copied into the workspace for the type check as
// .shapeshift/types/shapeshift-env.d.ts). Keep in step with the plugin API in
// packages/runtime/src/runtime.ts (pluginApi and UiService).
declare module '@shapeshift/runtime' {
  import type { ComponentType, ReactNode } from 'react'
  type SetState<T> = (value: T | ((prev: T) => T)) => void
  /** State owned by the shell: survives plugin hot swaps. */
  export function useShellState<T>(key: string, initial: T): [T, SetState<T>]
  /**
   * Persistent user data (survives app restarts and plugin swaps), versioned.
   * Raise `version` whenever the shape of the data changes, and add migrate[version]
   * that converts data of version-1 into the new shape. Values must be JSON.
   */
  export function useData<T>(key: string, options: {
    version: number
    initial: T
    migrate?: Record<number, (previous: any) => any>
  }): [T, SetState<T>]
  /** Plain values only: params travel through the navigator's state. */
  export type Params = Readonly<Record<string, string | number | boolean | null>>
  export interface Navigation {
    /** Open screen `name` (registered with ctx.ui.screen). */
    navigate(name: string, params?: Params): void
    /** Back to the previous screen (does nothing on the first one). */
    goBack(): void
    canGoBack(): boolean
  }
  export function useNavigation(): Navigation
  /** The params the current screen was opened with. */
  export function useParams(): Params
  /**
   * What the status bar / Dynamic Island and the home indicator cover at each edge of the screen,
   * in points. A screen without a header draws under the status bar: pad its top by `top`
   * (0 on screens with a header).
   */
  export function useSafeAreaInsets(): { top: number, right: number, bottom: number, left: number }
  export function Slot(props: { name: string, fallback?: ReactNode }): ReactNode
  export type { ComponentType }
}

declare module 'cordis' {
  interface Context {
    ui: {
      /**
       * Register the component for a screen (the main screen is 'home').
       * title: shown in the header (default: the name); header: show the header with the back
       * button (default: false for 'home', true for other screens); background: the screen's
       * background colour, painted in the header; sets light or dark status bar text (default: white).
       */
      screen(name: string, component: import('react').ComponentType<any>, options?: { title?: string, header?: boolean, background?: string }): () => void
      /** Add a component to a slot. */
      add(slot: string, component: import('react').ComponentType<any>, options?: { order?: number }): () => void
      store<T>(key: string, initial: T): { get(): T, set(value: T | ((prev: T) => T)): void, subscribe(fn: () => void): () => void }
    }
  }
}
