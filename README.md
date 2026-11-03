# Shapeshift

The product code, as a pnpm monorepo. Layout follows §7 of
`../shapeshift-experiment/docs/working-document.md`. The spikes in
`../shapeshift-experiment/spikes/` and the first Studio in `../shapeshift-experiment/studio/`
stay as the reference; code moves here package by package and gets rewritten in TypeScript.

```
shapeshift/
  packages/
    protocol/   shared message types and schemas for the device link (empty for now)
    host/       Node: agent bridge, git checkpoints, compiler, pre-checks, server, CLI (empty for now)
    runtime/    phone side, no Node APIs: Cordis root, loader, slots, useData, device link (empty for now)
  apps/
    studio/     the React Native app: the Pebble wrapper, chat, checkpoints, pairing
```

Until `runtime` moves over, the Studio runs the prototype's phone-side files directly from
`../shapeshift-experiment/spikes/runtime-proto/src` (see `apps/studio/metro.config.js`).

## Stack

| Concern | Choice |
|---|---|
| Language | TypeScript 7 (strict), across the repo |
| Package manager | pnpm workspaces, `node-linker=hoisted` (React Native's iOS/Android tooling expects a flat `node_modules`) |
| Phone app | React Native 0.88 CLI app (no Expo), Hermes, New Architecture |
| Wrapper UI | react-native-reanimated 4 + react-native-worklets, react-native-gesture-handler 3, react-native-svg |
| Plugin system | Cordis |
| Host runtime | Node ≥ 22.11 |
| Device link | WebSocket (`ws` on the host, the built-in WebSocket on the phone), schemas in zod |
| Plugin compiler | esbuild + React Native's Babel preset |
| Tests | Vitest for the packages; Jest (RN preset) for the app |

Known issue: `@typescript-eslint` does not support TypeScript 7 yet, so `pnpm lint` in the app
may fail until it does.

## The Studio app (`apps/studio/src`)

```
App.tsx          the shell: user's app (home slot) + Change button, notification, sheet
state/           the Studio's state and what can change it
  store.ts       state shape, useStudio()
  events.ts      host events -> state (change cards, checkpoints, notification)
  actions.ts     send, undo, go to a checkpoint, start fresh, sheet
  connection.ts  plugin runtime (Cordis) + device link to the host
  summary.ts     agent reply -> change title and details
platform/        phone plumbing: storage, pairing link, binary fingerprint
theme/           Pebble tokens: colours, type, spacing, radius, shadows
types/           declarations for the prototype's phone-side files
ui/
  components/    building blocks (Button, Card, Sheet, Toast, ChangeCard, …)
  screens/       full-screen: Welcome (pairing), Onboarding
  sheet/         the two tabs: ChatView, CheckpointsView
```

## Running the Studio

```sh
pnpm install
cd apps/studio/ios && pod install && cd ..
pnpm start            # Metro
pnpm ios              # or build ShapeshiftStudio.xcworkspace in Xcode
```

## Wrapper design

Pebble, see `../shapeshift-experiment/docs/design/shell-pebble.html`, with smaller buttons.

## What the host needs to add for the wrapper

The Studio already works with the current host (`shapeshift serve` from the spike): chat,
progress, change cards, the notification and undoing the latest change. These additions turn on
the rest. The Studio's side is in `apps/studio/src/state/` (`HostEvent` in `events.ts`,
`canGoTo` and `startFresh` in `actions.ts`).

| Feature in the Studio | Host change |
|---|---|
| Go back several steps, go forward again | device → host `rollback { to: <commit> }`, calling the existing `chat.rollback(commit)`. Answer with the existing `rolled-back { to }` event. |
| Start fresh | device → host `rollback { to: 'root' }` (or `fresh`): restore the workspace's first commit (no plugins). Answer with `rolled-back { to: 'root' }`. |
| Change card title and details | `turn-end` gets `summary: { title, details[] }`. Without it, the Studio uses the agent's reply (first sentence = title). A cheap model call after the turn can write it. |
| Suggestions under the input | `turn-end` gets `suggestions: string[]` (2–3 next changes for this app). Same cheap call. |
| Checkpoints after an app restart | Today the list is rebuilt from the chat the host replays on connect, so it only covers the host's in-memory chat buffer. Better: host → device `checkpoints { items: [{ id, title, summary, at }], current }`, read from git. |
| Progress steps | Already covered by `status { phase: working / checking / fixing / undoing }`. |
