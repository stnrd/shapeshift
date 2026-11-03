// Globals RN sets up at startup on the phone (setUpGlobals, setUpErrorHandling), minus the parts
// that would replace the host engine's timers and Promise. Imported first by entry.js.
if (globalThis.window === undefined) globalThis.window = globalThis
if (globalThis.self === undefined) globalThis.self = globalThis

// ErrorUtils: RN reports uncaught errors (from timers, event handlers, promises) through it.
export const fatal = []
globalThis.ErrorUtils = {
  _handler: (e, isFatal) => { fatal.push({ error: String(e?.message ?? e), isFatal }) },
  setGlobalHandler(fn) { this._handler = fn },
  getGlobalHandler() { return this._handler },
  reportError(e) { this._handler(e, false) },
  reportFatalError(e) { this._handler(e, true) },
  applyWithGuard(fn, ctx, args) { try { return fn.apply(ctx, args) } catch (e) { this._handler(e, false) } },
  applyWithGuardIfNeeded(fn, ctx, args) { return this.applyWithGuard(fn, ctx, args) },
  inGuard: () => false,
  guard: (fn) => fn,
}
