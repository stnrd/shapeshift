---
title: Support
description: How to get help with Shapeshift.
---

## Get help

- **Bugs and questions:** open an issue on
  [GitHub](https://github.com/stnrd/shapeshift/issues).
- **Email:** [support@getshapeshift.app](mailto:support@getshapeshift.app).
- **Security issues:** report them privately through
  [GitHub's security advisories](https://github.com/stnrd/shapeshift/security/advisories/new), not
  in a public issue.

## Common problems

**The Studio can't reach the host.** Start the host with `shapeshift --lan` and make sure the phone
is on the same network. If your computer's IP address changed, restart the host and pair again. If
the host picked the wrong address, pass the right one with `--url ws://<ip>:8787`. On iOS, allow Local
Network access for Shapeshift Studio in Settings.

**The Studio says the host or the app is out of date.** The phone and the host speak different
protocol versions. The message tells you which one to update.

**The agent doesn't start.** Check that it is installed and on your `PATH`, or point to it with
`--agent-bin`.

**A change broke my app.** Tap **Undo** in the chat, or open the **Checkpoints** tab and go back to
an earlier checkpoint.

**I want to pair with another computer.** Type `/unpair` in the chat, then scan the new computer's
QR code.
