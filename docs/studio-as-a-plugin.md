# The Studio as a plugin — approach A, implementation plan

**Status:** agreed (all five decisions settled), implementation not started
**Scope:** make the Studio's own UI (`apps/studio/src/studio-shell.tsx` and everything under `src/ui`, `src/state`, `src/i18n`, `src/theme`) an ordinary Shapeshift plugin, so it can be changed by chatting — with the same compile, type check, test render, checkpoint, hot swap and undo as the user's app.

---

## 0. The idea in one paragraph

The phone boots a **kernel** (device link, plugin loader, navigator, fallback panel) and then loads **one plugin named `@studio`** that draws everything the user knows as "the Studio": welcome and pairing, onboarding, the Change button, the chat sheet, the checkpoints browser, the toasts. It uses the same runtime, the same slots, the same `useData`, and it is shipped by the host into the project like any other plugin, so "make the chat sheet taller" is a normal turn with a normal checkpoint. Two things stay outside the plugin tier forever: the link that delivers code, and the loader that runs it. A third, deliberately tiny, thing sits beside them: a **recovery panel** that always exists, even when the Studio plugin is broken.

Two properties make this cheaper than it sounds:

1. **No protocol change.** `state.plugins` is already `name -> hash` for any names; `history`, `undo`, `rollback`, `reset` are already name-agnostic. Only a plugin *name* is new.
2. **The slot machinery already exists and is unused.** `ctx.ui.add(slot, C)` (`packages/runtime/src/core.ts:167`) and `Slot` (`:293`) are wired, error-isolated per entry, and rendered by the pre-check (`packages/target-react-native/src/precheck/smoke.ts:142-152`). Nothing has ever registered into a non-screen slot. The Studio chrome is the first one.

---

## 1. What the phone boots

Final render tree of the kernel (`apps/studio/src/studio-shell.tsx`, ~90 lines, no Studio UI imports):

```tsx
export function Shell() {
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <DeviceInsets>                                   {/* new: real insets outside screens */}
        <View style={{ flex: 1 }}>
          <AppNavigator runtime={runtime} EmptyHome={EmptyHome} />
          <Slot name="chrome" fallback={<Recovery />} /> {/* the Studio lives here */}
        </View>
      </DeviceInsets>
    </GestureHandlerRootView>
  );
}
const EmptyHome = () => <Slot name="empty-home" />;    {/* onboarding */}
```

Why a slot and not "the plugin renders the whole phone":

* `SlotBoundary` (`core.ts:244`) already catches a throwing entry and renders the slot's `fallback`. A broken Studio therefore *degrades* to the recovery panel instead of blanking the phone, and the user's app keeps rendering underneath. Inverted containment (the plugin owns the root) loses exactly that.
* Screens (`screen:home`, …) keep their current semantics: the newest registered entry wins, so a user plugin registering `home` always beats the Studio's onboarding.
* Nothing else in the kernel changes: `EmptyHome`, `appEmpty` and `onEmptyChange` disappear from `AppNavigator` (`apps/studio/src/ui/AppNavigator.tsx:34-46`) — the empty state becomes a slot, and the navigator stops importing the Studio theme, which also makes the export shell one import lighter.

### Boot order (matters)

```
1. createRuntime()                    → core + loader (unchanged)
2. createHostLink({ runtime })        → the device client, as a cordis service
3. load the bundled floor: @studio    → chrome renders at once, unpaired state
4. client.boot()                      → last committed set from cache (may replace @studio)
5. connect()                          → host sends `state`; @studio replaced if its hash differs
```

The floor (`src/studio-floor.generated.ts`) is the source of truth for "a phone that has never paired and has no host": without it, an unpaired phone would have no UI at all — the one thing the host can never provide.

---

## 2. Plugin API additions

The Studio needs six capabilities plugins don't have today. Everything else it already gets (`Slot`, `useShellState`, `useData`, `useNavigation`, `useParams`, `useSafeAreaInsets`, `react`, `react-native`, `cordis`, and the native modules svg / reanimated / worklets / gesture-handler / haptics / camera / webview).

| Addition | Where | Why / shape |
|---|---|---|
| `ctx.host` service | `apps/studio/src/host/service.ts` (new), registered on `runtime.root` | The link and the protocol, without UI semantics: `chat(text, images?)`, `undo()`, `rollback(to)`, `stop()`, `reset()`, `answer(id, values)`, `command(name, args)`, `pair(url, token)`, `startDemo()`, `unpair()`, `wake()`, `setConsent(v)`, readonly `status`, `history`, `commands`, `features`, `consent`; emits `chat`, `snapshot`, `history`, `command-reply`, `status`. This is `state/connection.ts` minus everything that is React. |
| `useHost()` | `plugin-api.ts` + precheck `.d.ts` | React view of the above (`status`, `history`, `commands`, `features`, `consent`) via `useSyncExternalStore`, same shape as `useData`. In an export there is no host: it returns the idle state, it does not throw. |
| `RuntimeOptions.extraApi` | `packages/runtime/src/runtime.ts` | Merged into `core.pluginApi`, so the Studio can attach `useHost` without teaching `@shapeshift/runtime` what a host is (that package is shared with exports; adding host code there would break `apps/studio/__tests__/export.test.ts:17`). Resolve the host lazily — `useHost` is only called during render, never at boot. |
| `InsetsProvider` | `packages/runtime/src/core.ts` | `useSafeAreaInsets()` reads `InsetsContext` (`:332`), which today only `ScreenHost` (`:376`) provides — so the chrome slot would get zeros. The kernel wraps the tree in a provider fed by `react-native-safe-area-context`; `ScreenHost` still overrides per screen (inner wins). |
| `react-native-image-picker` → `scope: "plugin"` | `packages/target-react-native/src/native.ts:64` | Today it is studio-only, so the chat could not attach a screenshot. Moving it to the plugin list is one word, removes a special case, and lets apps pick photos too (consistent with the documented "apps share the Studio's permissions"). Alternative if that is too much capability: `ctx.host.pickImage()` and keep the module studio-only. |
| i18n | inside the plugin | `i18next`/`react-i18next` are bare imports, and neither is in `shared` (`packages/target-react-native/src/index.ts:30`) nor in a project's `node_modules`, so plugin code cannot import them. A ~30-line `i18n/index.ts` in the plugin folder replaces them; `en.ts`/`nl.ts` move unchanged (§10). The kernel keeps a 6-line `deviceLocale()` (`src/platform/locale.ts`) for the `hello` locale. |

Deliberately **not** added: `StatusBar`, `Alert`, `Linking`, `KeyboardAvoidingView`, `useWindowDimensions`, haptics — anything a plugin can already do with React Native and the native modules in the binary stays out of the API. The rule: if a plugin can do it with React + react-native, it does not belong in the kernel.

### What the host service does *not* do

It does not keep the chat. `state/events.ts` (host event → chat item, progress, toast, suggestions) moves into the plugin: it is presentation logic, and it is the part we most want to be editable. The service speaks the protocol; the Studio plugin makes it a chat.

---

## 3. The `@studio` plugin

One plugin, not several. Plugins cannot import each other (`packages/engine/src/engine.ts:42` — a plugin is one folder with one entry, relative imports bundle *within* the folder), so splitting the Studio into `@studio-chat` + `@studio-sheet` would mean duplicating the theme and components. One folder keeps the whole Studio shareable and is what a component library wants anyway.

```
packages/host/studio-seed/plugins/@studio/
  index.tsx            apply(ctx): ctx.ui.add('chrome', Chrome), ctx.ui.add('empty-home', Onboarding)
  Chrome.tsx           the old studio-shell <Studio/>: gate on status (welcome vs app + sheet)
  store.ts             StudioState + useStudio()  (backed by ctx.ui.store, see below)
  events.ts            host event -> Item/Progress/Toast        (from src/state/events.ts)
  actions.ts           send/undo/rollback/reset/commands/images  (from src/state/actions.ts)
  summary.ts, theme.ts, format.ts, rejected.ts, sent-picture-size.ts
  i18n/{index,en,nl}.ts
  components/*         Button, Card, Chip, Pill, Tick, Toast, Sheet, SheetHeader, ChangeButton,
                       ChangeCard, ProgressCard, QuestionCard, AgentMessage, AiConsentDialog,
                       Brand, icons
  screens/{Welcome,Onboarding,Scanner}.tsx
  sheet/{ChatView,CheckpointsView,DraftContext}.tsx
  markdown/{Markdown,parse}.tsx
```

| From | To | Note |
|---|---|---|
| `src/ui/components/**`, `src/ui/screens/**`, `src/ui/sheet/**`, `src/ui/markdown/**`, `src/ui/format.ts`, `src/ui/rejected.ts`, `src/ui/sent-picture-size.ts` | `@studio/…` as above | ~1.8k lines, mostly unchanged |
| `src/theme/**`, `src/i18n/**` | `@studio/theme.ts`, `@studio/i18n/**` | `i18next` → local `t()` |
| `src/state/{store,events,actions,summary,pair-link}.ts` | `@studio/{store,events,actions,summary}.ts`, `Chrome.tsx` | `pair-link` (the "pair with another computer?" alert) becomes an event handler |
| `src/state/connection.ts` | split: `apps/studio/src/host/service.ts` (client, pairing, protocol) + `@studio` (all UI reaction) | the only file that is genuinely cut in two |
| `src/ui/AppNavigator.tsx`, `App.tsx`, `studio-shell.tsx`, `studio-shell.export.tsx` | stay in the kernel | shared with exports |

### State lifetime

The chat must survive a Studio edit, exactly as it does today. Inside the plugin the module scope is re-evaluated on every hot swap, so the store lives in the **shell store**: `ctx.ui.store('studio.state', initial)` (`core.ts:204`), read with `useSyncExternalStore` + selectors, same API the components already use. `clearShellState()` (`runtime.ts:65,80`) still resets it on unpair and project switches. Declarative preferences that must persist (`aiConsent`) stay where they are today: `deviceStore` via `ctx.host.consent` / `setConsent`.

Chat history stays in memory and is rebuilt from the host snapshot on connect — unchanged behaviour, no new persistence.

---

## 4. The one tier constant

`export const STUDIO_PLUGIN = '@studio'` in `@shapeshift/protocol`, with `isStudioPlugin(name)` next to it (today `name === STUDIO_PLUGIN`; a prefix rule only if it ever becomes several plugins). Four call sites, no more:

| # | File | Change |
|---|---|---|
| 1 | `packages/runtime/src/runtime.ts:60,74` (`reset`, `switchApp`) | unload app plugins only; keep the Studio loaded so the phone never has a moment without chrome |
| 2 | `packages/host/src/host.ts:436` (`reset`, `/reset`) | delete `plugins/*` **except** `plugins/@studio`, so "start from scratch" no longer wipes the Studio |
| 3 | `packages/export/src/export.ts` + the `exported-plugins.ts` writer | drop `@studio` from an exported app (it has no host, and the export shell is its own root) |
| 4 | `packages/host/src/projects.ts:161` (seed) and `apps/studio/studio/build.mjs` (floor) | the same constant is the folder it seeds and the key of the floor map |

Enforcement of the reserved slot name (`slot === 'chrome'` only from `@studio`) is **not** in v1: any plugin can already run arbitrary code on the phone, so it buys isolation, not security. If wanted later it is one check in `Ui.add`, with one caveat — during `apply()` the loader has not yet put the plugin in `byFiber` (it is only in `loading`, `packages/runtime/src/loader.ts:52,81`), so `pluginOf()` needs to consult `loading` too.

---

## 5. Recovery: three layers, one panel

| Layer | What it covers | Status |
|---|---|---|
| last-known-good rollback | the new `@studio` renders, then throws → loader rolls back (`loader.ts:133`), the phone keeps working | **exists** |
| bundled floor | host sent a Studio that cannot even start; or the phone is unpaired; or the host is unreachable | new, ~15 lines |
| recovery panel | nothing registers `chrome`, or the entry throws (`Slot` fallback + `SlotBoundary`) | new, ~50 lines |
| terminal | `/rollback`, `/reset` on the computer when the phone is stuck | **exists** |

`Recovery` shows one line ("The Studio didn't load") and two buttons: **Undo the last change** (`ctx.host.undo()`) and **Restore the built-in Studio** (reload the floor for `@studio` and skip host code for it until the next connect). It is the same class of thing as the existing `DataNotice` (`core.ts:267`) — kernel-drawn, unfakeable, two elements wide. If we ever want *zero* UI outside the tier, this panel is the only thing to delete, and then recovery is the terminal alone.

---

## 6. Host side

| Change | File |
|---|---|
| Ship the seed: `packages/host/studio-seed/plugins/@studio/**` is the canonical source (the host runs from source, like `src/agent/skills/`, so it ships as-is) | new folder |
| Seed a new project with it; never overwrite an existing `@studio` (the agent owns it after that) | `projects.ts:161` `prepareProject` |
| `/reset` keeps it (§4) | `host.ts:436` |
| New command `studio-restore` (`on: 'computer'`, not `phone`) — re-seed `plugins/@studio` from the floor as a normal commit, so it is undoable | `protocol/src/index.ts` `COMMANDS`, `cli.ts` |
| AGENTS.md: a short section — this folder is the Studio's own UI; it may be changed like anything else; **never remove the way back to the chat**; `ctx.host` is meant for here | `packages/host/src/agent/AGENTS.md` |

### The floor build (the piece that makes boot work)

`apps/studio/studio/build.mjs`, modelled exactly on `apps/studio/demo/build.mjs` (which already compiles plugin sources with the engine compiler and is `--check`ed by `apps/studio/__tests__/demo.test.ts`):

```
node studio/build.mjs          → writes src/studio-floor.generated.ts
node studio/build.mjs --check  → fails when it is stale (run by __tests__/studio-floor.test.ts)
```

Output is `{ '@studio': { hash, code } }` — the same shape `deviceStore` keeps, so the kernel can hand it straight to `loader.load(name, code, hash)`. Going through the loader (rather than importing the plugin statically, as `studio-shell.export.tsx` does) matters: the loader then owns disposal, `lastGood`, health checks and the `current` map, so a host version of `@studio` replaces the floor by name instead of fighting it.

Two details the demo build already solved and we should copy: normalise the `// plugins/@studio/index.tsx` path line in the compiled output so hashes are machine-independent, and **assert in a test that the floor's hash equals the engine's hash for the same source** — that pins the two pipelines together and means a freshly seeded project does not trigger a pointless chrome swap on first connect.

---

## 7. Phases

Each phase is a reviewable PR, green on `pnpm typecheck`, `pnpm test`, the app's jest suite, `node demo/build.mjs --check`, and `__tests__/export.test.ts`.

**Phase 1 — `ctx.host` (no visible change).**
Move `state/connection.ts` behind a cordis service; add `extraApi`, `useHost`, `InsetsProvider` + precheck `.d.ts` entries; bump `STUDIO_FINGERPRINT.runtime` to `studio-0.2` (`native.ts:91`) and leave `OLDER_STUDIO_BUILDS` empty so old phones are asked to update rather than silently missing the API; move `react-native-image-picker` to plugin scope (`native.ts:64`) with its pre-check mock, which the same bump covers. `state/*` keeps working through a thin adapter, so every existing test still means something.
*Accept:* `connection.test.ts`, `demo.test.ts` and the app behave exactly as before.

**Phase 2 — chrome slot + floor + tier, carrying one element.**
Kernel gets `Slot name="chrome"` with `Recovery`, `EmptyHome` as a slot, floor build script, seed in `packages/host`, `STUDIO_PLUGIN` and its four call sites. The `@studio` plugin for now contains only the **Change button + Toast**: the first needs the link status, the second needs the last change event, and both come from `ctx.host` — which is exactly what Phase 2 is proving.
*Accept:* the button and toast look and behave identically; deleting `plugins/@studio` on the host leaves the app usable with the recovery panel; `node studio/build.mjs --check` runs in its jest test.

**Phase 3 — pairing.**
Move `Welcome`, `Onboarding`, `Scanner` and the pair-link handler. Adds `host.pair`, `host.startDemo`, `host.offerPairLink`, and the cordis event the kernel emits for a deeplink (ignored when nothing is listening — a pairing link must never be applied silently).
*Accept:* fresh install → pairing screen → scan → chat; "Try the demo" still runs end to end; unpaired boot with no host shows the Welcome screen from the floor.

**Phase 4 — the sheet.**
Move `ChatView`, `CheckpointsView`, `Sheet`, `SheetHeader`, `ChangeCard`, `ProgressCard`, `QuestionCard`, `AgentMessage`, `AiConsentDialog`, `DraftContext`, `markdown/`, `actions.ts`, `events.ts`, `store.ts`, theme, i18n, images. At the end `studio-shell.tsx` is the kernel and nothing else.
*Accept:* the demo e2e test (`__tests__/demo.test.ts`), which drives the real state machine against a real host, passes with the plugin-based UI; streaming replies, undo, rollback, start-fresh, question cards, image attachments all work.

**Phase 5 — cleanup (same PR as 4 or right after).**
Drop `i18next`/`react-i18next`, shrink `shapeshift.studioOnly` in `apps/studio/package.json` to what is genuinely left (kernel + export shell + demo), delete the moved files, refresh `apps/studio/README.md` (it is already stale — it lists `src/studio.ts` and `src/ChatOverlay.tsx`), and document the `@studio` tier in `packages/runtime/src/core.ts`'s header comment.

**Then, and only then, the experiment:** pair, say "make the chat sheet taller / put the checkpoints behind a tab / give the Studio a dark theme", watch it hot swap, undo it. That is the actual acceptance test for the whole idea.

---

## 8. Tests

| Test | What it pins |
|---|---|
| `packages/host/test/studio-seed.test.ts` (new) | runs `createEngine().build({ dir: 'packages/host/studio-seed' })`: compile + typecheck + **test render** of the seed. The pre-check already renders every registered slot (`smoke.ts:142`), so a `@studio` that crashes while unpaired is caught before it can ever reach a phone. Needs a stub `host` service in the smoke runtime (`smoke.ts`) so `inject: ['host']` works. |
| `apps/studio/__tests__/studio-floor.test.ts` (new) | `node studio/build.mjs --check`, plus floor hash == engine hash for the same source |
| `apps/studio/__tests__/demo.test.ts` (existing) | the whole Studio flow against a real host — the strongest regression net for phases 1–4; moves with `state/` |
| `packages/host/test/host.test.ts` (extend) | `/reset` keeps `plugins/@studio`, removes everything else |
| `packages/host/test/export.test.ts` (extend) | an export has no `@studio` and no host |
| `apps/studio/__tests__/export.test.ts` (update) | the "every source file is in the export or listed studioOnly" rule must be kept honest while files move |
| `apps/studio/__tests__/i18n.test.ts` (move) | pointed at the plugin folder: no dynamic `t()` keys, a Dutch text for every literal, no unused entries (§10) |
| `packages/runtime/test/insets.test.ts` (new) | `InsetsProvider` reaching a slot, `ScreenHost` still overriding |
| manual | delete `plugins/@studio` on the host → recovery panel → Undo → back; edit the Studio badly → auto rollback |

---

## 9. Risks

| Risk | Mitigation |
|---|---|
| A broken Studio locks the user out of the chat | three recovery layers (§5) *and* the invariant written into AGENTS.md; the pre-check test-renders the seed unpaired |
| The kernel and the plugin drift into a mess of "who owns the sheet" | one rule: the service speaks protocol, the plugin speaks UI. Anything with a string in it belongs to the plugin |
| Rollback loop: last-good is also broken, host keeps pushing the same hash | the loader already skips an equal hash (`device.ts:187`); "restore the built-in Studio" stops applying host code for `@studio` until reconnect |
| `switchApp` flashes empty chrome | tier rule keeps `@studio` loaded across switches (§4, row 1); if a switch still flickers, keep the floor entry until the new set's `@studio` renders |
| Old phone binary, new `@studio` plugin using `ctx.host` | fingerprint bump (§7 Phase 1); hosts reject with "update the app", which is what the fingerprint is for |
| The Studio plugin's store dying on every edit | shell store (`ctx.ui.store`), not module scope (§3) |
| Insets silently 0 in the overlay | `InsetsProvider` + its test |
| A user's app plugin injecting `ctx.host` then exporting | documented in AGENTS.md: `ctx.host` exists in the Studio only; an export has none. Gate by tier later if it bites |

---

## 10. Decisions

All five are settled.

- **1 — one plugin, `@studio`.** No cross-plugin imports, one folder shares the theme and components (§3).
- **2 — per-project Studio.** Each project's `plugins/@studio` is its own, so a change to the Studio is a checkpoint in *that* project's history: one chat, one undo, no mode switch. Approach B (a second plugin set on the link) stays available later if you ever want one identical Studio everywhere.
- **3 — image picker widened.** `react-native-image-picker` moves from `scope: "studio"` to `scope: "plugin"` (`packages/target-react-native/src/native.ts:64`). The chat and apps then both import it by name; the fingerprint bump in Phase 1 covers the capability change.
- **4 — i18n: drop the library, keep the dictionaries.** `i18next` and `react-i18next` leave the app; a ~30-line `t()` lives in the plugin folder; `en.ts` and `nl.ts` move unchanged. What that costs and what it does not is below.
- **5 — `ctx.host` for every plugin.** Documented in AGENTS.md as Studio-only (an export has none), no tier gating. Zero extra rules.

### What decision 4 means

"Drop i18next" does **not** mean dropping Dutch, or the `t('English text')` convention: `en.ts` and `nl.ts` move byte-identical. It means replacing the *library* with ~30 lines inside the plugin folder, because `i18next`/`react-i18next` cannot be imported by plugin code (§2).

What the library actually does here today is small:

* keys are the English text, so `t('Cancel')` is a plain object lookup in `nl.ts`;
* `i18n/en.ts` holds exactly **two** entries, both `_other` plurals;
* the only features used are `{{var}}` interpolation and `_one`/`_other` selection — `t('… {{count}} change …', { count })` in `apps/studio/src/ui/sheet/CheckpointsView.tsx:105-106`;
* `tShared` translates the command summaries that come from `@shapeshift/protocol`.

So the replacement is:

```ts
// packages/host/studio-seed/plugins/@studio/i18n/index.ts
export function t(text: string, vars?: Record<string, string | number>): string;
  // key = text + (vars.count !== undefined ? (vars.count === 1 ? '_one' : '_other') : '')
  // value = nl[key] ?? en[key] ?? text, then replace {{name}} with vars.name
export const tShared = t;                                     // command texts
export function deviceLocale(): string;                        // the phone's BCP 47 tag
export function uiLocale(): string;                            // for date formatting
```

`apps/studio/__tests__/i18n.test.ts` keeps all its value, pointed at the plugin folder instead of `src/`: it rejects dynamic `t()` keys, demands a Dutch text for every `t('…')` literal in the Studio's code, and fails when a `nl.ts` entry is unused. That test is what keeps the two dictionaries honest, and it works the same without the library.

The rejected alternative was to keep `i18next` in the kernel and expose `t()`/`useTranslation()` to plugins: a new plugin-API surface, all the copy outside the editable plugin, and a new API call every time the Studio wants a string the kernel does not know — the one choice that would make the Studio's *wording* not agent-editable.

The only thing genuinely lost is plural rules for languages with more than two forms, which only matters if the Studio ships a language like Polish; by then the plugin can carry whatever it needs.

---

## 11. Explicitly out of scope

Per-plugin permissions (unchanged: apps still share the Studio's OS permissions), a second Studio for a second phone, making the *host* agent-editable, and any change to what an export contains beyond dropping `@studio`.
