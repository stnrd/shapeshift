// What a card can import from '@shapeshift/runtime' (for its type check). A card has no screens, so
// this is a part of plugin-env.d.ts: keep the two in step.
declare module '@shapeshift/runtime' {
  type SetState<T> = (value: T | ((prev: T) => T)) => void
  /** Like useState, but kept when a new version of the card is loaded. */
  export function useShellState<T>(key: string, initial: T): [T, SetState<T>]
  /**
   * Saved data of this copy of the card, versioned: survives restarts. Raise `version` whenever the
   * shape changes, and add migrate[version] that converts data of version-1. Values must be JSON.
   */
  export function useData<T>(key: string, options: {
    version: number
    initial: T
    migrate?: Record<number, (previous: any) => any>
  }): [T, SetState<T>]
}
