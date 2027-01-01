# The Studio as a plugin: the chrome owns the frame

**Status:** implemented (§10 records what landed, phase by phase, and §14 the places where the
code says something different from this plan).
**Scope:** phone app (`apps/studio`), runtime (`packages/runtime`), pre-check
(`packages/target-react-native`), host (`packages/host`), export (`packages/export`).
**Protocol:** unchanged.

## 1. Goal

Yesterday the Studio was the shell and the user's app was what it loaded. The goal is the
reverse of that relationship in one specific way: **the Studio's chrome — chat, checkpoints,
pairing, change button, toast — becomes a plugin, the same kind of thing as the app, and it
decides where on the phone the user's app goes.**

Why bother:

- The plugin tier is the only part of Shapeshift that changes running UI without shipping a new
  binary. Today the chrome is compiled in, so every chrome change is a release.
- If the chrome is a plugin, editing the Studio is the normal app flow: say it, see it,
  checkpoint, undo — no second chat, no second history, no mode switch.
- The chrome owns the frame, so "chat as a dock at the bottom", "frame the app in a bezel",
  "side by side on iPad" are ordinary layout in an editable folder instead of a kernel change.

The invariant that must survive the move, restated from `apps/studio/src/state/index.ts`:

> If every plugin is broken, the chat, undo, checkpoints and pairing still work.

becomes

> No chrome failure leaves the user without a way back.

Three things already do the heavy lifting: the loader rolls a crashing version back to the last
one that worked (`packages/runtime/src/loader.ts`), the Studio plugin is also compiled into the
binary so "the built-in Studio" is a boot path rather than a special case, and the terminal on
the computer already has `reset`, `rollback` and `project-*`.

## 2. The shape

The kernel becomes: create the runtime, start the built-in chrome, render one slot.

```tsx
// apps/studio/src/studio-shell.tsx, after this design
export function Shell() {
  const link = useLink();                    // device client + boot + deeplink + wake (today: state/connection.ts)
  return (
    <GestureHandlerRootView style={styles.fill}>
      <AppProvider render={() => <AppNavigator runtime={runtime} onEmptyChange={link.setAppEmpty} />}>
        <InsetsProvider insets={link.insets}>
          <Slot name={CHROME} fallback={<BareApp />} />
        </InsetsProvider>
      </AppProvider>
    </GestureHandlerRootView>
  );
}
```

The chrome (`plugins/studio`, §6) renders the whole frame and puts the app where it wants it:

```tsx
// packages/studio-plugin/src/index.tsx
function Studio() {
  const s = useStudio();                     // the chrome's own presentation state (ctx.ui.store)
  if (!s.ready) return <Booting />;
  if (!s.paired || s.pairing) return <Welcome />;
  if (s.appEmpty) return <Onboarding />;
  return (
    <View style={fill}>
      <AppView />                            {/* the app: @shapeshift/runtime */}
      <ChangeButton s={s} />
      <Sheet open={s.sheet.open} onClose={closeSheet} header={<SheetHeader />}>
        {s.sheet.tab === 'chat' ? <ChatView /> : <CheckpointsView />}
      </Sheet>
      <Toast s={s} />
    </View>
  );
}

export default {
  name: 'studio',
  inject: ['ui', 'studio'],
  apply(ctx) {
    ctx.ui.add(CHROME, Studio);
  },
};
```

"The app" stops being the outermost React tree and becomes a kernel component mounted inside
the chrome. `AppNavigator` (`apps/studio/src/ui/AppNavigator.tsx`) does not change; it is
kernel-owned in both the Studio and an exported app.

## 3. What the kernel keeps

Only what cannot be a plugin:

| part | why |
|---|---|
| the device link + loader + rollback | it delivers plugin code, so it exists before any plugin runs |
| storage (`platform/storage.ts`, `platform/data-storage.ts`) | it feeds the link and `useData` |
| the native module map (`platform/native.ts`) | `require()` target for plugin imports |
| `AppNavigator` + `@react-navigation` | plugins must not depend on a navigation library |
| `AppProvider` / `AppView`, the chrome slot and its fallback, the insets provider | the boundary itself |
| the built-in chrome registration | boot before pairing, recovery |
| one recovery pill (§3.5) | the only way back when the chrome is gone |

Everything else moves: the chat, checkpoints, welcome, onboarding, scanner, change button,
toast, sheet, markdown, theme, i18n and the presentation state that drives them.

## 4. New mechanisms

### 4.1 `AppView`: the kernel hands the app to a plugin

`AppNavigator` cannot live in the runtime package (no `@react-navigation` there, and the core
takes React/React Native as arguments, `packages/runtime/src/core.ts`), so the core owns a
context that the shell fills and the chrome consumes:

```ts
const AppContext = React.createContext<(() => ReactNode) | null>(null);

function AppProvider({ render, children }) {
  return h(AppContext.Provider, { value: render }, children);
}

function AppView() {
  const render = React.useContext(AppContext);
  return render ? render() : h(RNView, { testID: 'shapeshift-app-view' });
}
```

`AppView` joins `pluginApi`, so plugins get it from `@shapeshift/runtime`. The Studio shell also
calls `bindPluginApi(core)` at boot (as `apps/studio/src/studio-shell.export.tsx` already does)
and `packages/runtime/src/index.ts` re-exports the plugin API, so the chrome's
`import { AppView } from '@shapeshift/runtime'` resolves both in the Metro build and in the code
the host compiles.

Rules the chrome must follow, and that the pre-check can police:

- render `AppView` **exactly once**;
- never re-create it inline (`<AppView/>` is a module-level component; an inline arrow remounts
  the app tree on every render);
- the fallback and the pre-check render the placeholder, so chrome code must not assume layout
  from it.

In the pre-check, `AppView` should render the real `home` screen through the existing
`ScreenHost` (`core.ts`) instead of a placeholder: the pre-check then composes the real chrome
with the real app, which is this design's main risk area (§10).

### 4.2 The chrome slot is a singleton slot

`Slot` renders every entry of a non-screen slot, and screens only the newest. A chrome that
renders twice means two `AppView`s and two `NavigationContainer`s, so:

```ts
export const CHROME = 'chrome';
const SINGLETON = new Set([CHROME]);
const shown = name.startsWith('screen:') || SINGLETON.has(name) ? entries.slice(-1) : entries;
```

This inherits the swap guarantee screens already rely on: the new version registers before the
old one is disposed, so a hot swap shows no fallback flash.

### 4.3 `ctx.studio`: the link as a service

The chrome is plugin code now, so it needs what the shell owns today: the device client, the
checkpoint list, host features and commands, pairing, the image picker and durable preferences.
One contract, one implementation in the Studio, one stub everywhere else:

```ts
export interface StudioLink {
  state(): StudioLinkState;      // ready, paired, link, rejected, url, hostFeatures, hostCommands,
                                 // checkpoints, currentId, undoId, aiConsent, appEmpty, demo
  subscribe(fn: () => void): () => void;
  chat(text: string, images?: ChatImage[]): void;
  answer(id: string, value: Record<string, QuestionValue>): void;
  stop(): void;
  undo(): void;
  rollback(to: string): void;
  reset(): void;
  command(name: string, args?: string): void;
  pair(url: string, token: string): void;
  unpair(): Promise<void>;
  pickImages(source: 'library' | 'camera', max: number): Promise<PickResult>;
  prefs: { get(key: string): Promise<string | null>; set(key: string, value: string): Promise<void> };
  onEvent(fn: (e: HostEvent, at: number) => void): () => void;
  onCommands(fn: (names: string[]) => void): () => void;
  opening(): string | null;
  setAppEmpty(empty: boolean): void;
}
```

The presentation mapping stays in the chrome: turning host events into chat items
(`apps/studio/src/state/events.ts`, ~280 lines) is presentation, not transport, which is why the
service exposes raw events and not items. `createCore({ link })` builds the service; without a
`link` you get the stub, which is exactly what the pre-check and an exported app want.

`packages/target-react-native/src/precheck/plugin-env.d.ts` grows by roughly 70 lines: `AppView`
plus the `ctx.studio` declaration with structural copies of the few protocol types the chrome
touches (`CheckpointInfo`, `QuestionField`, `ChatImage`, `DeviceStatus`). That file already states
the rule to keep it in step with the plugin API — this is the same chore, once.

### 4.4 Insets reach the chrome

`useSafeAreaInsets()` returns zeros outside a screen, and `react-native-safe-area-context` is
`scope: "always"` in `packages/target-react-native/src/native.ts`, so plugins cannot import it.
The core exports its existing insets context (`InsetsProvider`) and the shell wraps the chrome
slot in it. Inside `AppView`, `ScreenHost` overrides per screen exactly as today.

### 4.5 The built-in chrome and the keep rule

The chrome must exist before any host code arrives (boot, pairing, recovery) and must also be
editable from the project, so there is one source and two build paths:

- `packages/studio-plugin` is a workspace package. `apps/studio` imports it for the binary; the
  host copies its sources into `plugins/studio` for the editable copy (§7).
- `Loader.register(name, plugin)` starts a plugin object without `new Function` and records it in
  `current` **and** `lastGood`, so the loader's own rollback restores the built-in when a
  host-sent version crashes.
- `createRuntime({ builtin })` registers them at boot and again after `reset()` / `switchApp()`
  (both clear `lastGood` today).
- `createDeviceClient({ keep: ['studio'], onKeptMissing })`: the unload loop in `apply()` skips
  protected names. Without it the demo host (which sends its own set with no `studio`) and a
  `/reset` from an older host would unload the chrome. A kept name that the state leaves out starts
  its built-in version instead of keeping the loaded one: a checkpoint from before the host ever
  sent a chrome (a project's `init`, a `/reset`) means the chrome of the binary, so an undo there
  lands on it rather than on the version the user just undid.

### 4.6 The recovery pill

The fallback is the only kernel UI in the app:

```tsx
const BareApp = () => (
  <View style={fill}>
    <AppView />
    <Pressable testID="shapeshift-restart-studio" onPress={() => runtime.restartBuiltin('studio')}>
      <Text>{languageOf(deviceLocale()) === 'nl' ? 'Start de Studio opnieuw' : 'Restart the Studio'}</Text>
    </Pressable>
  </View>
);
```

It lives inside `fallback`, so it appears exactly when the chrome is missing or crashed. Same
class of thing as the shell-owned `DataNotice` in `core.ts`, and the same reason.

## 5. What happens when things break

| event | what the user sees | mechanism |
|---|---|---|
| boot, before the host answers | built-in chrome, welcome | `builtin` registered at boot |
| host sends a new `studio` version | swap, no flash | singleton slot, start before dispose |
| that version crashes on first render | built-in chrome returns | `register()` seeded `lastGood` → `rollback` |
| it crashes later | built-in chrome, then rollback | `reportError` → `pendingRollback` |
| the pre-check rejects it | phone keeps the previous version | `held()` in `packages/host/src/host.ts` |
| the chrome plugin is missing or unloaded | bare app + pill | `Slot` fallback |
| the chrome's `apply()` throws | bare app + pill | `load-failed`, nothing registered |
| an app screen crashes | slot fallback inside `AppView` | unchanged (`SlotBoundary`) |
| offline boot | committed set from cache | `device.ts` `boot()`, unchanged |

## 6. What the plugin tier does not allow, and what that forces

This is where the days go: the chrome imports things a plugin may not.

1. **`i18next` / `react-i18next` must go.** Projects have no `node_modules` (the host gitignores
   it and installs nothing), so the compiler's bundled tier finds nothing. Replace with a
   ~40-line i18n module in the plugin: `en.ts` / `nl.ts` are already plain objects, `t(text, vars)`
   stays the same function, `useT()` replaces `const { t } = useTranslation()` in 14 files, and
   ~166 `t('…')` literals stay untouched.
2. **`react-native-safe-area-context` must go** → §4.4.
3. **Navigation must survive a remount.** `AppNavigator` gains `initialState` / `onStateChange`
   fed from `ctx.ui.store('app:nav')` in the kernel's `AppView`, so a chrome crash puts the user
   back on the same screen with the same params. Screen-local hook state is still lost; anything
   worth keeping is in `useData` / `useShellState` already.
4. **Image picking stays kernel-side.** `react-native-image-picker` is `scope: "studio"`, so it
   becomes `ctx.studio.pickImages`. Cheaper and narrower than promoting the package to plugin
   scope, which would add mocks, permissions and a fingerprint entry for every app.
5. **Durable chrome preferences need a home.** `ChangeButton` writes its drag position through
   `deviceStore`, which plugins cannot reach → `ctx.studio.prefs` over the same store, namespaced
   `studio:`. Not `useData`: `runtime.reset()` clears app data.
6. **Module state must become shell state.** The chat, progress, toasts, draft and the
   `sentImages` map live in module globals today (with a Fast Refresh `globalThis` hack in
   `state/store.ts`). Plugin code is re-evaluated on every swap, so they move to
   `ctx.ui.store('studio.chat', …)` / `useShellState`, and the send-images map becomes a plain
   object inside that store.
7. **Fine as they are:** `react-native-svg`, `-reanimated`, `-worklets`, `-gesture-handler`,
   `-vision-camera`, `-vision-camera-barcode-scanner` are all `scope: "plugin"`, so icons, the
   sheet spring, the change button drag and the QR scanner move untouched. `Linking`, `Alert`,
   `AppState` and `KeyboardAvoidingView` are core React Native.
8. **The demo** stays kernel-side (it is a host) and is reached through `ctx.studio.opening()`
   and the `demo` flag in `ctx.studio.state()`.

## 7. Code movement

Into `packages/studio-plugin/src/` (~3 300 lines):

| from `apps/studio/src/` | lines | notes |
|---|---|---|
| `ui/components/*` (20 files) | ~1 200 | `deviceStore` → `ctx.studio.prefs` |
| `ui/sheet/*` (ChatView, CheckpointsView, DraftContext, sent-picture-size) | ~680 | state imports → chrome store + `ctx.studio` |
| `ui/screens/{Welcome,Onboarding,Scanner}` | ~400 | `platform/deeplink.ts` moves in with Scanner |
| `ui/markdown/*` | ~210 | pure |
| `ui/{format,contrast,rejected}.ts` | ~120 | pure |
| `state/{store,actions,events,summary,pair-link}.ts` | ~900 | `connection.ts` does **not** move |
| `theme/index.ts`, `i18n/*` | ~180 | minus i18next (§6.1) |

Stays in the kernel (~600 lines after the move): `App.tsx`, a rewritten `studio-shell.tsx`,
`ui/AppNavigator.tsx`, `platform/{native,storage,data-storage,webview,images}.ts`, `demo/*`,
`exported-plugins.ts`, and `state/connection.ts` rewritten as the `StudioLink` implementation
without the presentation store.

## 8. Host changes

1. **`packages/studio-plugin`** is a workspace package so the host can ship it: `export-cli.ts`
   resolves the repo by walking up from its own module, which an installed `@shapeshift/host`
   cannot do for `apps/studio`. The host copies it into `plugins/studio`; Metro imports the same
   package for the binary. Its own type check must run against
   `packages/target-react-native/src/precheck/plugin-env.d.ts` so `pnpm typecheck` catches what
   the host's pre-check would.
2. **Seed on open:** `prepareProject` (called from `serve.ts`) copies `plugins/studio` in when it
   is missing. Covers new projects, legacy projects and the first open of this build.
3. **`/reset` keeps the chrome:** `host.reset()` deletes `plugins/` wholesale; make it preserve
   (or re-seed) `plugins/studio`. "Start from scratch" means an empty *app*, not a Studio nobody
   can edit.
4. **The pre-check protects the chrome for free:** `plugins/studio` is a normal folder, so it is
   type checked, test rendered slot by slot (including `chrome`) and held back when broken. An
   agent that breaks the Studio never lands it.
5. **Export:** filter `studio` out of the exported plugin list (`packages/export/src/export.ts`
   and the list `export-cli.ts` writes); an export is the user's app and has no `ctx.studio`.
   Add `@shapeshift/studio-plugin` to `shapeshift.studioOnly.packages` in
   `apps/studio/package.json`, add the new Studio-side paths to `studioOnly.files`, and extend
   `apps/studio/__tests__/export.test.ts` so `packages/studio-plugin/**` counts as Studio-only —
   its "knows every source file" case is the guard that fails otherwise.
6. **Agent guidance:** `packages/host/src/agent/AGENTS.md` gains a section: `plugins/studio` is the
   Studio itself; keep `ctx.studio` and `<AppView/>`; render `AppView` exactly once; the `studio`
   folder name and the `chrome` slot are reserved; the user's app screens still live in the other
   folders.

## 9. Deltas

- **Protocol: none.** The chrome travels as an ordinary plugin in `state.plugins` and the code
  messages, so caching, `held`, checkpoints and rollback need no changes.
- **Fingerprint: bump** `STUDIO_FINGERPRINT.runtime` to `studio-0.2`
  (`packages/target-react-native/src/native.ts`). A project whose chrome calls `ctx.studio` on an
  older binary would crash; `prepareProject` re-stamps the project and `OLDER_STUDIO_BUILDS`
  stays empty.
- **Runtime API:** `AppProvider`, `AppView`, `InsetsProvider`, `CHROME`, `Loader.register`,
  `createRuntime({ builtin })`, `createDeviceClient({ keep })`, the `StudioLink` contract + stub.
- **Plugin API:** `AppView`, `ctx.studio`, and the values of `@shapeshift/protocol` a plugin may
  need (`ROOT`, `IMAGE_MAX_COUNT`, `PROTOCOL`, `olderSide`, `bindCommands`, `matchCommands`,
  `parseCommand`, `summarize`, `createStubLink`). The chrome was kernel code until now, so it read
  those from the package; as a plugin it gets them through `require()` like any plugin.
- **Pre-check:** `plugin-env.d.ts` additions; optionally a `REACT_WARNINGS` entry for
  "AppView is mounted more than once".

## 10. Phases

Each phase is shippable on its own and leaves the app working.

| phase | work | gate |
|---|---|---|
| **0. Kernel foundations** (~1.5 d), landed | `StudioLink` + service + stub; `state/connection.ts` becomes its implementation; `AppProvider` / `AppView` / `InsetsProvider` / `bindPluginApi`; fingerprint bump; `plugin-env.d.ts` | the app looks exactly as it does today; `packages/runtime/test/*` and the studio's `connection`, `actions`, `export` tests pass; new core test for the stub link and the placeholder `AppView` |
| **1. Slot and floor** (~1 d), landed | `CHROME` singleton slot; `Loader.register` + `builtin` + `keep` + `restartBuiltin`; `packages/studio-plugin` skeleton holding only ChangeButton + Toast; kernel renders the slot with `BareApp` + pill | change button and toast come from the plugin; throwing inside it shows the bare app and the pill restores the chrome; the demo set (no `studio`) keeps the chrome |
| **2. Welcome, onboarding, scanner** (~1 d), landed | i18n without i18next, theme, `pair` / `unpair` / `openLink` / `pickImages` / `prefs` | unpaired boot; pairing by link and by QR; `/unpair`; `i18n.test.ts` moved along |
| **3. The sheet** (2–3 d), landed | chat, checkpoints, events, actions, commands; navigation state persistence | every chat flow on a device: turn, question, stop, undo, rollback, `/reset`, attach an image, and crash → pill → same screen |
| **4. Host, export, docs** (~1 d), landed | seed on prepare, keep on reset, export filter, `studioOnly`, export guard, `AGENTS.md` | an export contains no `studio` and no `ctx.studio`; a fresh project opens with an editable chrome; an agent edit to the chrome is checkpointed and undoable |

The sheet is last on purpose: it is the recovery surface, so it moves only when everything a user
needs to get out of trouble already lives outside it.

Phases 1–3 landed together, in one commit. They cannot be shipped apart: the change button and the
toast import the chat's state, the theme and the icons, so "a skeleton holding only those two"
would have had to keep a second copy of each. Phase 0 did ship alone, exactly as planned.

## 11. Tests

- `packages/runtime/test/core.test.ts`: a singleton slot shows only the newest entry; `AppView`
  renders the provider's tree and a placeholder without one; the stub link satisfies the contract.
- `packages/runtime/test/{loader,reset}.test.ts`: `register()` seeds `lastGood`; a crashing
  replacement rolls back to the built-in; `reset()` and `switchApp()` re-register it.
- `packages/runtime/test/device.test.ts`: `keep` names are never unloaded; a later state that
  contains them loads them normally.
- `packages/target-react-native/test/precheck.test.ts`: the `chrome` slot renders against the stub
  link, with the real home screen composed through `ScreenHost`.
- `apps/studio/__tests__/export.test.ts`: `packages/studio-plugin/**` is Studio-only; the export's
  plugin list has no `studio`.
- `packages/host/test/*`: `prepareProject` seeds `plugins/studio`; `reset()` keeps it; the
  pre-check holds a broken chrome back.

## 12. Risks

- **Two chromes.** Only the singleton rule prevents it; regressing it means two
  `NavigationContainer`s. The `REACT_WARNINGS` tripwire is cheap insurance.
- **`AppView` identity.** It must stay a module-level component; an inline render prop remounts
  the whole app tree.
- **Remount on chrome failure.** Mitigated by navigation state in the shell store, not eliminated:
  screen hook state is lost.
- **A chrome that breaks above the app.** Under this design a chrome that throws before rendering
  `AppView` means the app is not mounted at all until the pill is pressed.
- **Slot collisions.** A chrome edit that registers `screen:home` steals the app's main screen.
  Documented rule; a pre-check warning for the reserved folder is a possible follow-up.

## 13. Alternatives, and the one open question

- **A. Chrome as a slot around the app (kernel keeps the frame).** Cheaper: no `AppView`, no
  singleton rule, no navigation-state persistence, no remount on chrome failure. The kernel's JSX
  stays the frame, so chrome can overlay the app but never contain it: a chat dock that shrinks
  the app, a bezel, or a tablet split view would each be a binary change.
- **B. Two plugin sets (a Studio project next to the app project).** The right answer only if one
  Studio should serve all apps; it buys two histories, two undo targets and a "which one am I
  editing" affordance.
- **D. A design-system module and no plugin chrome.** Set dressing; does not reach the goal.
- **Bands.** Let the chrome declare content above and below a kernel-mounted app. Gets most asks
  with none of the reverse-dependency cost, but cannot frame, scale or overlap the app.

**The open question this PR exists to answer:** is "the chrome can contain and transform the app
view" worth three concepts (`ctx.studio`, `AppView`, singleton chrome slot) and the extra rules
above? Phase 1 is the cheapest experiment: a chrome plugin that wraps a real app view and can be
crashed on demand. If the answer turns out to be no, phase 0 and the link service are still worth
keeping and the rest is dropped in favour of A.

## 14. What landed, and where the code differs from this plan

Written after implementing §10. Each difference has a reason; none changes the shape in §2.

- **`InsetsProvider` already existed** in `packages/runtime/src/core.ts` (it gave slots the insets
  of the screen around them); the shell now wraps the chrome slot in it instead of adding it.
- **`protocol` gained `STUDIO_PLUGIN = 'studio'`.** The name is needed in four places that do not
  import each other — the binary's built-in plugin, the host's `plugins/studio`, the export filter
  and the agent guidance — so it lives beside `PROTOCOL`, not in a string literal in each.
- **`Loader.register(name, plugin)` starts an object the binary has.** `lastGood` remembers the
  object, not just code, so `rollback` can restore the built-in chrome after a version the host
  sent crashed. The version hash for a built-in is `'builtin'`.
- **The pre-check needs no special case for the chrome.** `plugins/studio` is an ordinary folder,
  so `plugins/studio` is compiled, type checked and test rendered like any plugin. The one change
  in `precheck/smoke.ts`: every slot is now rendered inside `AppProvider`, so a slot that mounts
  the app composes the real home screen through `ScreenHost` instead of hitting the placeholder.
- **`plugins/studio` is seeded by `prepareProject` and re-seeded by `host.reset()`.** One
  difference from §8.2: the sources are copied from `packages/studio-plugin/src` in the checkout
  the host runs from (as `export-cli.ts` resolves the repo), so an *installed* host without that
  folder logs a warning and leaves the project without an editable chrome instead of failing to
  open.
- **`contrast.ts` stayed in the kernel.** `ui/AppNavigator.tsx` is kernel-owned and needs
  `isDark()`; nothing in the chrome does. The kernel's few own colours (the background behind the
  app, the empty home, the recovery pill) are in `src/ui/palette.ts`.
- **The kernel watches `appEmpty`, not the chrome.** The chrome can be the thing that crashed, so
  a small kernel component (`AppEmpty` in `studio-shell.tsx`) reads `useScreens()` and calls
  `link.setAppEmpty`, and the chrome only reads the flag.
- **The pairing deep link moved into the chrome** (with `platform/deeplink.ts` and the Scanner),
  because pairing is the chrome's job now. The kernel keeps the app-lifecycle part: `AppState`
  → `wake()`.
- **`ctx.studio` grew four members the plan did not list:** `defaultUrl` (the pairing form's
  placeholder), `startDemo()` (the demo host stays in the kernel, §6.8), `consent(allow)` (the App
  Store 5.1.2 consent is recorded by the chrome but stored by the link) and `unpair()` returning
  a promise so the chrome can clear its store afterwards.
- **The chrome's own tests run in `apps/studio`.** `packages/studio-plugin` has a type check of
  its own (against the runtime's real types); its tests live in `packages/studio-plugin/test` but
  run with the Studio's jest setup (`roots` in `apps/studio/jest.config.js`) so both sides share
  one React, one set of native mocks and one i18n language.
- **The i18n test now scans both trees.** The demo's prompts and replies are text the user reads
  and they live in the kernel, so `t('…')` literals are collected from `packages/studio-plugin/src`
  and `apps/studio/src` alike.
