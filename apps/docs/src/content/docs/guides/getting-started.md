---
title: Getting started
description: Install the host on your computer, run the Studio on your phone and pair them.
---

You need a Mac or Linux computer with Git, [Node.js](https://nodejs.org) 22.18 or newer and one of
these coding agents:

| Agent | `--agent` | |
|---|---|---|
| [OpenCode](https://opencode.ai) | `opencode` | Works with a free model. |
| [Claude Code](https://claude.com/claude-code) | `claude` | |
| [Codex](https://github.com/openai/codex) | `codex` | Experimental |
| [pi](https://github.com/badlogic/pi-mono) | `pi` | Experimental |
| [Mistral Vibe](https://github.com/mistralai/mistral-vibe) | `vibe` | |

You install the agent yourself, and log in to it if it asks. Shapeshift uses the one on your `PATH`.

## 1. Install and start the host

On your computer:

```sh
curl -fsSL https://getshapeshift.app/install.sh | bash
shapeshift --lan
```

`--lan` lets phones on your network connect. Without it, only your own computer can.

The host uses the first agent it finds, in the order of the table, and shows which one. Add
`--agent <name>` to pick another. [Host options](/reference/host-options/) lists the rest.

The installer needs no `sudo` and about 460 MB of disk space. If `shapeshift` isn't found afterwards,
follow the line it printed about your `PATH`.

## 2. Get the Studio

**iPhone:** install [Shapeshift Studio from the App Store](https://apps.apple.com/app/id6847282562).

**Android:** until the Studio is in Google Play, build it from source (this needs [pnpm](https://pnpm.io)):

```sh
git clone https://github.com/stnrd/shapeshift.git
cd shapeshift
pnpm install
cd apps/studio
pnpm start      # Metro, keep it running
pnpm android    # in a second terminal
```

To build the iPhone app from source instead, run `bundle install` and `bundle exec pod install` in
`apps/studio/ios`, then `pnpm ios` in place of `pnpm android`.

## 3. Pair

With your phone on the same network, scan the QR code the host prints (it works for five minutes; type `2` for a new one), then tell
the agent what to build. On iOS, allow Local Network
access when the Studio asks.

:::tip
No computer at hand? [Try the demo](/guides/demo/).
:::

## Update or uninstall

To update, run the install command again and restart the host. Your apps stay as they are.

To uninstall:

```sh
rm -rf ~/.local/share/shapeshift ~/.local/bin/shapeshift
```

Your apps and pairings are in `~/.shapeshift`; delete that folder too if you don't want to keep them.

## Run from source

To work on Shapeshift itself, use a clone and [pnpm](https://pnpm.io). `pnpm serve` takes the same
options as `shapeshift`:

```sh
git clone https://github.com/stnrd/shapeshift.git
cd shapeshift
pnpm install
pnpm serve --lan
```
