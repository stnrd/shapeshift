// The Studio's plugin API, as plugins see it (copied into the project for the type check as
// .shapeshift/types/shapeshift-env.d.ts). Keep in step with the plugin API in
// packages/runtime/src/runtime.ts (pluginApi and UiService) and the service in
// packages/runtime/src/link.ts (StudioLink).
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
  /**
   * The user's app: the views the app's plugins registered, drawn by the shell. The chrome plugin
   * decides where it goes. Render it exactly once, and never through a component defined inline
   * (a new component type remounts the app tree, its navigation state included).
   */
  export function AppView(): ReactNode
  export type { ComponentType }

  // ---------------- the device link (ctx.studio) ----------------
  // Structural copies of what the chrome touches: the same shapes as @shapeshift/protocol.
  export interface CheckpointInfo {
    id: string
    title: string
    /** ms */
    at: number
  }
  export interface QuestionOption {
    value: string
    label: string
    description?: string
  }
  export interface QuestionField {
    key: string
    /** "string" (free text, or one of `options`), "multiselect", "boolean", "number", "integer", ... */
    type: string
    title?: string
    description?: string
    options?: QuestionOption[]
    custom?: boolean
    required?: boolean
    placeholder?: string
    minItems?: number
    maxItems?: number
    default?: QuestionValue
  }
  /** One answer value: text, a number, yes/no, or several picked options. */
  export type QuestionValue = string | number | boolean | string[]
  /** An image attached to a message: sent to the computer by its id, with base64 data. */
  export interface ChatImage {
    id: string
    mime: string
    data: string
  }
  /** An image the user picked for the next message. */
  export interface PickedImage {
    id: string
    uri: string
    mime: string
    base64: string
    width: number
    height: number
  }
  export type PickSource = 'library' | 'camera'
  export type PickResult = { images: PickedImage[] } | { problem: 'permission' | 'no-camera' | 'failed', message?: string }
  /** 'idle' (not started or unpaired), 'connecting', 'connected', 'disconnected', 'rejected'. */
  export type LinkState = 'idle' | 'connecting' | 'connected' | 'disconnected' | 'rejected'
  /** Why the computer refused this phone (a `reject` message). */
  export interface Reject {
    reason: string
    /** reason 'protocol': the versions the host speaks. */
    supported?: number[]
  }
  /** What a host chat event looks like. `type` says which fields it carries. */
  export interface ChatEventBody {
    type: 'user' | 'text' | 'tool' | 'status' | 'turn-end' | 'rolled-back' | 'error' | 'question' | 'answered'
    turn?: number
    text?: string
    delta?: string
    name?: string
    path?: string
    phase?: string
    message?: string
    outcome?: string
    errors?: Record<string, string[]>
    changed?: boolean
    stopped?: boolean
    summary?: { title: string, details: string[] }
    current?: string
    id?: string
    title?: string
    fields?: QuestionField[]
    cancelled?: boolean
    images?: { id: string }[]
    suggestions?: string[]
    commit?: string
    [k: string]: unknown
  }
  /** What the chrome needs to know about the link, as one snapshot. */
  export interface StudioLinkState {
    ready: boolean
    paired: boolean
    url: string | null
    link: LinkState
    everConnected: boolean
    rejected: Reject | null
    hostFeatures: readonly string[]
    hostCommands: readonly string[]
    checkpoints: readonly CheckpointInfo[]
    currentId: string | null
    undoId: string | null
    aiConsent: boolean
    appEmpty: boolean
    demo: boolean
  }
  export type { ChatEventBody as HostEvent }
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
      /**
       * Add a component to a slot. 'chrome' shows only its newest entry: it is the Studio itself,
       * and two of them would be two apps on screen.
       */
      add(slot: string, component: import('react').ComponentType<any>, options?: { order?: number }): () => void
      store<T>(key: string, initial: T): { get(): T, set(value: T | ((prev: T) => T)): void, subscribe(fn: () => void): () => void }
    }
    /**
     * The device link: the computer this phone is paired with, its checkpoints and commands, the
     * chat, and this phone's own settings. Everything the Studio's chrome needs from the link,
     * and nothing of how it is shown.
     */
    studio: {
      state(): import('@shapeshift/runtime').StudioLinkState
      subscribe(fn: () => void): () => void
      chat(text: string, images?: import('@shapeshift/runtime').ChatImage[]): void
      answer(id: string, value: Record<string, import('@shapeshift/runtime').QuestionValue>): void
      stop(): void
      undo(): void
      rollback(to: string): void
      reset(): void
      command(name: string, args?: string): void
      pair(url: string, token: string): Promise<void>
      unpair(): Promise<void>
      pickImages(source: import('@shapeshift/runtime').PickSource, max: number): Promise<import('@shapeshift/runtime').PickResult>
      prefs: { get(key: string): Promise<string | null>, set(key: string, value: string): Promise<void> }
      onEvent(fn: (e: import('@shapeshift/runtime').ChatEventBody, at: number) => void): () => void
      /** The whole conversation, on connect and after a project switch. */
      onSnapshot(fn: (s: any) => void): () => void
      /** The message the app wants to send for the user (the demo's opening), or null. */
      opening(): string | null
      setAppEmpty(empty: boolean): void
    }
  }
}
