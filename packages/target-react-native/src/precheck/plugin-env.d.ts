// The Studio's plugin API, as plugins see it (copied into the project for the type check as
// .shapeshift/types/shapeshift-env.d.ts). Keep in step with the plugin API in
// packages/runtime/src/{core,host,runtime}.ts and the protocol values there.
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
   * (0 on screens with a header). A component outside a screen (in the Studio's chrome slot) gets
   * the phone's insets too.
   */
  export function useSafeAreaInsets(): { top: number, right: number, bottom: number, left: number }
  export function Slot(props: { name: string, fallback?: ReactNode }): ReactNode

  // ---- the device link (the Studio only: an exported app runs on the phone alone) ----
  /**
   * The link to the computer, as it is now: the same object `ctx.host.state` holds, re-rendering
   * when it changes. In an exported app it is always the idle state (never throws).
   */
  export function useHost(): HostState
  /** What the link is doing. */
  export type LinkState = 'idle' | 'connecting' | 'connected' | 'disconnected' | 'rejected'
  export interface HostState {
    /** The phone finished starting: the pairing and the cached plugins are loaded. */
    ready: boolean
    status: LinkState
    /** Why the computer refused this phone, until the next pairing. */
    rejected: { reason: string, supported?: number[] } | null
    /** This phone is paired with a computer (or the demo). */
    paired: boolean
    /** The address of the computer it pairs with. */
    url: string | null
    /** It has been connected since the app started: "reconnecting" instead of "connecting". */
    everConnected: boolean
    /** Pairing with a code: the address being tried, until it connects or is refused. */
    pairingTo: string | null
    /** The user allowed their messages and images to go to the AI agent. */
    consent: boolean
    /** The /commands the computer runs for this phone. */
    commands: readonly string[]
    /** What the computer can do that older hosts can't. */
    features: readonly string[]
    /** The checkpoint list, from the computer's git history. */
    history: History | null
    /** The address a Studio on this computer listens on unless it says otherwise. */
    defaultUrl: string
    /** The address of the demo host inside the app (a pairing with no computer). */
    demoUrl: string
  }
  /** What the link reports, as it happens. */
  export interface HostEvents {
    chat: ChatEvent
    snapshot: ChatSnapshot
    'command-reply': CommandReply
    state: HostState
    'pair-failed': { url: string, local: boolean }
    reset: null
    'pair-link': PairLink
  }
  /**
   * `ctx.host`: the protocol, without any UI. Listen for what happens with `ctx.on(…)` (the events
   * are declared at the bottom of this file), and draw it however you like.
   */
  export interface HostService {
    readonly state: HostState
    subscribe(fn: () => void): () => void
    /** Listen for what the link reports; returns the unsubscribe (give it to ctx.effect). */
    on<E extends keyof HostEvents>(event: E, listener: (payload: HostEvents[E]) => void): () => void
    chat(text: string, images?: readonly ChatImage[]): void
    undo(): void
    rollback(to: string): void
    stop(): void
    reset(): void
    answer(id: string, answer: Record<string, QuestionValue>): void
    command(name: string, args: string): void
    pair(url: string, token: string): void
    /** Pair with the demo host inside the app; returns its opening message, to queue in the chat. */
    startDemo(t: (text: string) => string): string
    unpair(): Promise<void>
    wake(): void
    setConsent(yes: boolean): void
    /** The Studio's t(), for what the demo host inside the app says. */
    setTexts(t: (text: string) => string): void
    getPref(key: string): Promise<string | null>
    setPref(key: string, value: string): Promise<void>
  }

  // ---- what @shapeshift/protocol gives plugins (values, not just types) ----
  /** The empty app, before the first change (and after starting fresh). */
  export const ROOT: string
  export const IMAGE_MAX_COUNT: number
  export const IMAGE_MAX_SIDE: number
  export const IMAGE_TYPES: readonly string[]
  export const PROTOCOL: number
  export function olderSide(device: unknown, supported: readonly number[]): 'app' | 'host'
  /** A pairing link's contents: shapeshift://pair?url=<ws-url>&token=<code>. */
  export interface PairLink { url: string, token: string }
  /** The computer refused this phone: why (auth, fingerprint, protocol), and the versions it speaks. */
  export interface Reject { t?: string, reason: string, supported?: number[] }
  export function parsePairLink(link: string | null | undefined): PairLink | null
  /** A command a user can type, with what to ask before it runs. */
  export interface CommandSpec {
    name: string
    summary: string
    args?: string
    confirm?: { question: string, detail: string, yes: string }
    on: 'computer' | 'phone'
    phone?: boolean
  }
  /** A command with what runs it on this side. */
  export type BoundCommand<Run> = CommandSpec & { run: Run }
  export function bindCommands<Run>(runs: Partial<Record<string, Run>>): BoundCommand<Run>[]
  export function parseCommand<C extends CommandSpec>(commands: readonly C[], line: string, opts?: { slash?: boolean }): { command: C, args: string } | null
  export function matchCommands<C extends CommandSpec>(commands: readonly C[], typed: string): C[]
  /** The title and details of a change, from the agent's reply. */
  export interface Summary { title: string, details: string[] }
  export function summarize(reply: string): Summary

  // ---- the conversation and the checkpoints, as the link reports them ----
  export interface CheckpointInfo { id: string, title: string, summary?: string, at: number, skipped?: boolean }
  export interface History { t: 'history', checkpoints: CheckpointInfo[], current: string, undo: string | null }
  export type QuestionValue = string | number | boolean | string[]
  export interface QuestionOption { value: string, label: string, description?: string }
  export interface QuestionField {
    key: string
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
  export interface ChatImage { id: string, mime: string, data: string }
  export interface ChatEventBody {
    type: 'user' | 'text' | 'tool' | 'status' | 'turn-end' | 'rolled-back' | 'error' | 'question' | 'answered'
    turn?: number
    text?: string
    delta?: string
    name?: string
    path?: string
    phase?: string
    detail?: string
    message?: string
    outcome?: string
    errors?: Record<string, string[]>
    held?: string[]
    fixes?: number
    changed?: boolean
    stopped?: boolean
    summary?: Summary
    current?: string
    id?: string
    title?: string
    fields?: QuestionField[]
    cancelled?: boolean
    images?: { id: string }[]
    [k: string]: unknown
  }
  export type ChatEvent = ChatEventBody & { t: 'chat' }
  export type ChatEntry =
    | { type: 'user', turn: number, text: string, images?: { id: string }[] }
    | { type: 'reply', turn: number, text: string }
    | { type: 'question', turn: number, id: string, title: string, fields: QuestionField[] }
    | { type: 'answered', turn: number, id: string, text?: string, cancelled?: boolean, images?: { id: string }[] }
    | (ChatEventBody & { type: 'turn-end' })
    | { type: 'rolled-back', commit: string, to: string, current: string, title?: string }
    | { type: 'reset' }
    | { type: 'cleared' }
  export interface NumberedEntry { seq: number, at: number, entry: ChatEntry }
  /** The conversation so far, on connect and after a project switch. */
  export interface ChatSnapshot { t: 'chat-snapshot', entries: NumberedEntry[], live?: { turn?: number, phase: string, text: string } }
  export interface CommandReply { t: 'command-reply', name: string, text: string }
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
    /** The link to the computer (the Studio only; an exported app has none). */
    host: import('@shapeshift/runtime').HostService
    /** Keep a listener of this plugin's, and drop it when the plugin goes (see ctx.host.on). */
    effect(execute: () => (() => void) | void, label?: string): void
  }
}
