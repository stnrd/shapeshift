# Shapeshift

The product code, as a pnpm monorepo. Layout follows §7 of
`../shapeshift-experiment/docs/working-document.md`. The spikes in
`../shapeshift-experiment/spikes/` and the first Studio in `../shapeshift-experiment/studio/`
stay as the reference; code moves here package by package and gets rewritten in TypeScript.

```
shapeshift/
  packages/
    protocol/   message types for the device link (host <-> phone)
    host/       Node: device link server, git checkpoints, compiler, pre-checks, chat bridge, CLI
    runtime/    phone side, no Node APIs: Cordis root, loader, slots, useData, device link
  apps/
    studio/     the React Native app: the Pebble wrapper, chat, checkpoints, pairing
  docs/         prototype-to-PoC plan, security standard, user experience, todo, design/ (wrapper designs)
```

The packages have no build step: each one's `exports` points at its TypeScript source, which
Metro, Vitest and `tsc` read directly. The host runs its source on Node too (type stripping,
Node ≥ 22.18), so its relative imports end in `.ts` and it uses only syntax Node can strip.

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
  actions.ts     send, stop, undo, go to a checkpoint, start fresh, sheet
  connection.ts  plugin runtime (Cordis) + device link to the host
  summary.ts     agent reply -> change title and details
demo/            demo mode: a host inside the app, for trying the Studio without a computer
  host.ts        answers the device link like the real host (pairing, code, chat, stop, checkpoints, undo)
  script.ts      what the demo can do: the opening message, the changes, the reply to anything else
  bundles.generated.ts  its plugins, compiled from apps/studio/demo/plugins by `pnpm demo:build`
platform/        phone plumbing: storage, pairing link, binary fingerprint
i18n/            texts in English (en.ts, the source) and Dutch (nl.ts); the phone's language picks one
theme/           Pebble tokens: colours, type, spacing, radius, shadows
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

## Running the host

```sh
pnpm serve            # = shapeshift (serve is the default command); --help for the options
```

It needs [OpenCode](https://opencode.ai) and keeps everything in `~/.shapeshift` (`--home` changes that).
To pair, scan the QR code it prints with the phone's camera (`--no-qr` turns it off). A real phone
needs an address it can reach: `pnpm serve --host 0.0.0.0 --url ws://<LAN or Tailscale IP>:8787`.
A numbered menu lists what you can do: `1` reset the project (asks to confirm; undo on the phone brings it back), `2` pair a device, `3` list the projects, `0` quit.

### Projects

Each project is one app: its own plugins, checkpoints and agent. The host serves one at a time,
and the phone follows it. Type these in the terminal where the host runs, or in the phone's chat
bar (typing `/` lists them):

```text
/project-list                     the projects, numbered; * is the one being served (or 3)
/project-new <name>               a new, empty project; switches to it
/project-open <number|name>       switch to another project
/project-rename <number> <name>   rename one
```

A switch keeps the phone paired and connected. It gets the other app's plugins and checkpoint list
and a "Switched to" notice in the chat; the agent restarts in the other project. The phone keeps
each app's data apart, so switching back brings the first app back with its data. A switch waits
for a running agent turn to end.

On disk: `~/.shapeshift/projects.json` (the list), `devices.json` (pairings, shared by all
projects) and `projects/<id>/` (one git repo each). A `~/.shapeshift/default` from before
projects is kept in place as the project "default", with its pairings. Projects used to be called
workspaces: the first start moves `workspaces.json` and `workspaces/` to the new names.

`--project <dir>` serves just that folder, without the list or the commands, and keeps its
pairings inside it: for one host per user (`docs/prototype-to-poc.md`).

To wipe everything (all projects, their history and the pairings), stop the host and run
`pnpm reset:projects`. On the next `pnpm serve` the phone is rejected and shows the Welcome screen; scan
the new QR code to pair again.

## Demo mode

For trying the Studio without a computer, and for Apple's reviewer: on the Welcome screen, tap the
info icon and then **Try the demo**. The Studio pairs with `demo://shapeshift`, a host that runs
inside the app (`src/demo`). `connection.ts` opens it instead of a WebSocket; nothing else in the
Studio knows about the demo.

The demo sends one message itself ("I would like you to write the snake game and do it Nokia 3310
style.") and builds Snake. After that it knows two changes, in either order: make the phone red and
add a to-do list. It answers anything else with what you can ask for. Undo, the Checkpoints tab and
`/reset` work, and the demo is still there after an app restart. Type `/unpair` to leave it.

The plugins are the ones an agent wrote in a real session (`apps/studio/demo/plugins`). After
changing them, the compiler or the plugin API, run `pnpm demo:build` in `apps/studio`; a test fails
when the generated file is out of date.

## Wrapper design

Pebble, see `docs/design/shell-pebble.html`, with smaller buttons.

## What the host needs to add for the wrapper

The Studio already works with the current host (`packages/host`): chat,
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
| Progress steps | Already covered by `status { phase: working / checking / fixing / undoing / stopping }`. |
