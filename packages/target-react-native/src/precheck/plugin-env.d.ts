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
    /** The change's summary line, when the agent's reply had one. */
    summary?: string
    /** ms */
    at: number
    /** Made after going back to an earlier checkpoint: this one was skipped over. */
    skipped?: boolean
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

  // ---------------- the commands the chat bar runs ----------------
  /** The question asked before a command runs. */
  export interface CommandConfirm {
    question: string
    detail: string
    yes: string
  }
  export interface CommandSpec {
    /** Lower case, typed with or without a leading "/". */
    name: string
    summary: string
    /** What it takes after the name (e.g. "<name>"); a command without it takes nothing. */
    args?: string
    /** Asked before it runs; it runs only on yes. */
    confirm?: CommandConfirm
    /** What it acts on: the computer (the phone needs a connection to run it) or the phone. */
    on: 'computer' | 'phone'
    /** The phone may have the computer run it (`command`). */
    phone?: boolean
  }
  export type CommandName = 'reset' | 'clear' | 'pair' | 'project-list' | 'project-new' | 'project-open' | 'project-rename' | 'project-delete' | 'unpair' | 'quit'
  /** A command with what runs it on this side. */
  export type BoundCommand<Run> = CommandSpec & { name: CommandName, run: Run }
  export function bindCommands<Run>(runs: Partial<Record<CommandName, Run>>): BoundCommand<Run>[]
  export function parseCommand<C extends CommandSpec>(commands: readonly C[], line: string, options?: { slash?: boolean }): { command: C, args: string } | null
  export function matchCommands<C extends CommandSpec>(commands: readonly C[], typed: string): C[]

  // ---------------- the protocol (what the phone and the computer agree on) ----------------
  /** The protocol version this app speaks; `olderSide` says who has to update on a mismatch. */
  export const PROTOCOL: number
  /** The empty app: the checkpoint with no plugins, which undo also returns to. */
  export const ROOT: string
  /** At most this many images in one message. */
  export const IMAGE_MAX_COUNT: number
  export function olderSide(device: unknown, supported: readonly number[]): 'app' | 'host'

  /** The title and details of a change, from the agent's reply. */
  export interface Summary {
    title: string
    details: string[]
  }
  export function summarize(reply: string): Summary

  // ---------------- the conversation, as the host keeps it ----------------
  /** A turn's end: its result, as the chat shows it. */
  export interface TurnEndEntry {
    type: 'turn-end'
    turn: number
    outcome: 'succeeded' | 'failed' | 'interrupted'
    /** Whether the plugins changed: a turn that only answered or asked something changes nothing. */
    changed: boolean
    error?: string | undefined
    errorCode?: string | undefined
    /** The turn's last checkpoint. */
    commit: string
    summary: Summary
    /** Plugin -> problems, for the plugins that did not compile or were held back. */
    errors: Record<string, string[]>
    held: string[]
    fixes: number
    ms: number
    /** The user stopped the turn; no fix rounds followed. */
    stopped?: boolean
  }
  export type ChatEntry =
    | { type: 'user', turn: number, text: string, images?: { id: string }[] }
    /** What the agent said, up to the end of its turn or up to a question it asked. */
    | { type: 'reply', turn: number, text: string }
    | { type: 'question', turn: number, id: string, title: string, fields: QuestionField[] }
    | { type: 'answered', turn: number, id: string, text?: string, cancelled?: boolean, images?: { id: string }[] }
    | TurnEndEntry
    /** Undo or a rollback: `current` is the checkpoint the app is on now (ROOT: empty), `title` its title. */
    | { type: 'rolled-back', commit: string, to: string, current: string, title?: string }
    /** Started from scratch: no plugins, and a new agent session. */
    | { type: 'reset' }
    /** The chat was cleared: a phone shows only what follows. */
    | { type: 'cleared' }
  /** An entry as it is kept: numbered from 1 in the order it was added, with the time (ms). */
  export interface NumberedEntry {
    seq: number
    at: number
    entry: ChatEntry
  }
  /** The turn running now, so a phone that connects mid-turn still sees it. */
  export interface LiveTurn {
    turn?: number
    phase: string
    text: string
  }
  /** The whole conversation, on connect and after a project switch. */
  export interface ChatSnapshot {
    t: 'chat-snapshot'
    entries: NumberedEntry[]
    live?: LiveTurn
  }

  // ---------------- the checkpoints (the host's history message) ----------------
  export interface History {
    t: 'history'
    /** Oldest first; the empty app (ROOT) is implied before them. */
    checkpoints: CheckpointInfo[]
    /** The checkpoint the app is on now, or ROOT. */
    current: string
    /** Where `undo` goes (a checkpoint id or ROOT); null when there is nothing to undo. */
    undo: string | null
  }

  // ---------------- the link and the shell's services ----------------
  /** Durable preferences of the chrome. Namespaced: they don't collide with the link's own keys. */
  export interface StudioPrefs {
    get(key: string): Promise<string | null>
    set(key: string, value: string): Promise<void>
  }
  /** The device link, as the chrome (a plugin) sees it: everything it needs, and how it is shown. */
  export interface StudioLink {
    /** Where a computer on this machine listens unless it says otherwise (for the pairing form). */
    readonly defaultUrl: string
    /** The current snapshot. Its identity changes when something in it changes. */
    state(): StudioLinkState
    subscribe(fn: () => void): () => void
    chat(text: string, images?: ChatImage[]): void
    answer(id: string, value: Record<string, QuestionValue>): void
    stop(): void
    undo(): void
    /** Go to a checkpoint (an id from `checkpoints`, or ROOT). Only for a host with the 'rollback' feature. */
    rollback(to: string): void
    reset(): void
    /** Have the computer run one of its commands (`/project-open 2` is ('project-open', '2')). */
    command(name: string, args?: string): void
    pair(url: string, token: string): Promise<void>
    /** Pair with the demo host that lives in the app: a first look, and what App Review uses. */
    startDemo(): Promise<void>
    /** The user allowed (or took back) sending their messages to the AI agent. */
    consent(allow: boolean): void
    /** Forget the pairing and delete the app data on this phone (the computer's project is untouched). */
    unpair(): Promise<void>
    /** Pick images for a message. The image picker is Studio-only, so it lives behind this call. */
    pickImages(source: PickSource, max: number): Promise<PickResult>
    /** Durable preferences of the chrome (the change button's position, for one). */
    prefs: StudioPrefs
    /** A host chat event, raw: the chrome decides what it shows. `at`: when it happened. */
    onEvent(fn: (e: ChatEventBody, at: number) => void): () => void
    /** The whole conversation, on connect and after a project switch: the chat is built from it again. */
    onSnapshot(fn: (s: ChatSnapshot) => void): () => void
    /** The message the app wants to send for the user (the demo's opening), or null. */
    opening(): string | null
    /** The app became empty (`true`) or got a home screen again (`false`). */
    setAppEmpty(empty: boolean): void
  }
  /** A link to nothing: no computer, no settings, no images. What the pre-check renders with. */
  export function createStubLink(): StudioLink
  /** State owned by the shell: survives plugin hot swaps. */
  export interface ShellStore<T> {
    get(): T
    set(value: T | ((prev: T) => T)): void
    subscribe(fn: () => void): () => void
  }
  export interface UiService {
    screen(name: string, Component: ComponentType<any>, options?: { title?: string, header?: boolean, background?: string }): () => void
    add(slot: string, Component: ComponentType<any>, options?: { order?: number }): () => void
    store<T>(key: string, initial: T): ShellStore<T>
  }
  /** What the link knows about the connection, for a plugin that shows it. */
  export interface DeviceStatus {
    state: LinkState
    rejected: Reject | null
    codeReceived: number
    codeRejected: number
    attempts: number
    /** From the host's welcome: an agent turn is running. */
    hostBusy: boolean
  }
}

declare module 'cordis' {
  interface Context {
    /**
     * Run `execute` on the context's fiber: when the plugin is swapped or disposed, what it returns
     * is called (the cleanup). `label` names the effect in the reason it was disposed.
     */
    effect(execute: () => unknown, label?: string): unknown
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
     * chat, and this phone's own settings. Declared once, as StudioLink, so the check and the app
     * cannot drift apart.
     */
    studio: import('@shapeshift/runtime').StudioLink
  }
}
