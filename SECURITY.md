# Security

## Reporting a vulnerability

Please report vulnerabilities privately through
[GitHub's security advisories](https://github.com/stnrd/shapeshift/security/advisories/new), not in
a public issue, pull request or discussion.

Say what is affected (the host, the Studio app, the device link), how to reproduce it, and what an
attacker can do with it. A proof of concept helps but is not required.

You get an answer within a week. Once the fix is out, the advisory is published, with credit to you
if you want it.

Only the latest release is supported: fixes are not backported.

## How Shapeshift is meant to run

The host runs on your own computer, with your user's permissions, and so does the coding agent it
starts. Shapeshift is a tool for building apps from your own computer, for yourself.

- **Pairing:** the QR code holds a one-time token. Pairing gives the phone its own secret; after
  that, the phone signs a fresh challenge from the host each time it connects.
- **Code:** every plugin the host sends is addressed by its hash and signed with the phone's
  secret. The phone refuses code whose hash or signature doesn't match.
- **Network:** the host listens on `127.0.0.1` by default, and on every network interface with `--lan`. The device link is plain WebSocket, without
  TLS: keep it on your own network, or reach it through [Tailscale](https://tailscale.com) or a
  tunnel. Don't expose the host's port to the internet.

## Known limitations

These are known and planned. Reports about them are welcome when they show a way to go further than
described here.

- **Apps you build share the Studio's permissions.** The Studio asks for the camera when you pair,
  so an app you build can use the camera without asking again. Per-app permissions are planned, and
  come before apps can be shared between people.
- **Web pages inside an app** get no camera, microphone, location or file access, whatever the app
  asks for. They do share one cookie store across apps.
- **No TLS on the device link** (see above).
- **The coding agent is not sandboxed.** It runs like any agent you start in a terminal, with the
  permissions you give it in its own settings.
