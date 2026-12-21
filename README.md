<p align="center">
  <img src="apps/studio/ios/ShapeshiftStudio/Images.xcassets/AppIcon.appiconset/icon-1024@1x.png" width="96" alt="Shapeshift app icon" />
</p>

<h1 align="center">Shapeshift</h1>

<p align="center">
  <strong>Describe an app. Watch it appear on your phone.</strong>
</p>

<p align="center">
  <a href="https://github.com/stnrd/shapeshift/actions/workflows/ci.yml"><img src="https://github.com/stnrd/shapeshift/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-Apache--2.0-blue" alt="License: Apache-2.0" /></a>
  <img src="https://img.shields.io/badge/platforms-iOS%20%7C%20Android-lightgrey" alt="Platforms: iOS and Android" />
</p>

<p align="center">
  <a href="https://apps.apple.com/app/id6847282562">App Store</a> ·
  <a href="https://getshapeshift.app">Docs</a> ·
  <a href="#quick-start">Quick start</a> ·
  <a href="#how-it-works">How it works</a>
</p>

## What it is

Shapeshift turns your phone into the place where you build apps. You chat with a coding agent from
the Shapeshift Studio app; the agent runs on your own computer, writes the app, and it appears on
your phone seconds later, running for real. Ask for a change, try it, and undo it if you don't like
it.

## Features

- **Live on your phone.** Every change is checked and pushed to the Studio while you watch: no
  build, no install, no cable.
- **Bring your own agent.** Works with [Claude Code](https://claude.com/claude-code),
  [Codex](https://github.com/openai/codex), [pi](https://github.com/badlogic/pi-mono),
  [Mistral Vibe](https://github.com/mistralai/mistral-vibe) and [OpenCode](https://opencode.ai)
  (works with a free model).
- **Checked before it lands.** A type check and a test render run before each change reaches the
  phone; when one fails, the agent fixes it first.
- **Undo anything.** Every change is a checkpoint (a git commit underneath). Go back to any of them
  from the phone.
- **Real native features.** Apps can use the camera, barcode scanning, web views, haptics, SVG
  graphics, animations and gestures.
- **Take it with you.** [Export](https://getshapeshift.app/guides/export/) an app as a normal React
  Native project, without the Studio, to build and release yourself.
- **Several apps, one host.** Each app is a project with its own code, history and data.
- **Self-hosted.** The host runs on your machine; your code and your agent stay there.

## Quick start

You need a Mac or Linux computer with Git, [Node.js](https://nodejs.org) 22.18 or newer and one of the
agents above.

**1. Install and start the host** on your computer:

```sh
curl -fsSL https://getshapeshift.app/install.sh | bash
shapeshift --lan
```

It uses the first agent it finds; pick another with `--agent claude`, `codex`, `pi`, `vibe` or
`opencode`. `shapeshift --help` lists the other options. To update, run the install command again.

**2. Get the Studio** on your phone.

- **iPhone:** install [Shapeshift Studio from the App Store](https://apps.apple.com/app/id6847282562).
- **Android:** until it is in Google Play, build it from source (this needs [pnpm](https://pnpm.io)):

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

**3. Pair.** With your phone on the same network, scan the QR code the host prints, then tell the
agent what to build.

> [!TIP]
> No computer at hand? Tap the info icon on the Studio's Welcome screen, then **Try the demo**.

## How it works

```mermaid
flowchart LR
  subgraph Phone
    S[Studio app] --> R[Your app, running live]
  end
  subgraph Computer["Your computer"]
    H[Host] --> A[Coding agent]
    H --> C[Compiler + checks]
    H --> G[Git checkpoints]
  end
  S <-- "chat, code, checkpoints<br/>(device link)" --> H
```

The **host** gets your message from the phone and hands it to the agent, which writes the app as
plugins in a git repo. The host compiles each plugin, type-checks it, renders it once in a test,
and commits it as a checkpoint. Then it sends the code to the **Studio**, which loads it and shows
your app.

The device link is plain WebSocket and meant for your own network. To reach the host from anywhere,
put it behind [Tailscale](https://tailscale.com) or a tunnel. More in the
[docs](https://getshapeshift.app).

## Security

Please report vulnerabilities privately through
[GitHub's security advisories](https://github.com/stnrd/shapeshift/security/advisories/new), not in
a public issue. [SECURITY.md](SECURITY.md) has the details and the security model.

Known limitation: apps you build share the Studio's permissions. The Studio asks for the camera
when you pair, so an app you build can use it without asking again. Per-app permissions are planned.

## License

[Apache-2.0](LICENSE).
