---
title: Getting started
description: Start the host on your computer, run the Studio on your phone and pair them.
---

You need [Node.js](https://nodejs.org) 22.18 or newer, [pnpm](https://pnpm.io) and one of these
coding agents:

| Agent | `--agent` | |
|---|---|---|
| [OpenCode](https://opencode.ai) | `opencode` | Default. Works with a free model. |
| [Claude Code](https://claude.com/claude-code) | `claude` | |
| [Codex](https://github.com/openai/codex) | `codex` | Experimental |
| [pi](https://github.com/badlogic/pi-mono) | `pi` | Experimental |
| [Mistral Vibe](https://github.com/mistralai/mistral-vibe) | `vibe` | Experimental |

If the agent is missing, the host tells you how to install it.

## 1. Start the host

On your computer:

```sh
git clone https://github.com/stnrd/shapeshift.git
cd shapeshift
pnpm install
pnpm serve --host 0.0.0.0 --url ws://<your-computer's-LAN-IP>:8787
```

Add `--agent <name>` to pick an agent. [Host options](/reference/host-options/) lists the rest.

## 2. Run the Studio

Until the Studio is in the App Store and Google Play, build it from source:

```sh
cd apps/studio
pnpm start      # Metro
pnpm ios        # or: pnpm android
```

For iOS, run `bundle install` and then `bundle exec pod install` in `apps/studio/ios` first.

## 3. Pair

Scan the QR code the host prints, then tell the agent what to build. On iOS, allow Local Network
access when the Studio asks.

:::tip
No computer at hand? [Try the demo](/guides/demo/).
:::
