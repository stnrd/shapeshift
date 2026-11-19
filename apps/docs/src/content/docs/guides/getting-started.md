---
title: Getting started
description: Start the host on your computer, run the Studio on your phone and pair them.
---

You need [Node.js](https://nodejs.org) 22.18 or newer, [pnpm](https://pnpm.io) and one of the
agents on your `PATH`: [Claude Code](https://claude.com/claude-code),
[Codex](https://github.com/openai/codex), [pi](https://github.com/badlogic/pi-mono) or
[OpenCode](https://opencode.ai).

## 1. Start the host

On your computer:

```sh
git clone https://github.com/stnrd/shapeshift.git
cd shapeshift
pnpm install
pnpm serve --host 0.0.0.0 --url ws://<your-computer's-LAN-IP>:8787
```

Pick an agent with `--agent claude`, `codex`, `pi` or `opencode`; `pnpm serve --help` lists the
other options.

## 2. Run the Studio

Until the Studio is in the App Store and Google Play, build it from source:

```sh
cd apps/studio
pnpm start      # Metro
pnpm ios        # or: pnpm android
```

For iOS, run `pod install` in `apps/studio/ios` first.

## 3. Pair

Scan the QR code the host prints, then tell the agent what to build.

:::tip
No computer at hand? Tap the info icon on the Studio's Welcome screen, then **Try the demo**.
:::
