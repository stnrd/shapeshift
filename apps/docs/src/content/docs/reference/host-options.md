---
title: Host options
description: Every option of the shapeshift command.
---

```sh
shapeshift [options]
```

| Option | What it does | Default |
|---|---|---|
| `--lan` | Let phones on your network connect: listens on `0.0.0.0` and puts this computer's LAN IP in the pairing code | off |
| `--agent <name>` | The coding agent: `opencode`, `claude`, `codex`, `pi` or `vibe` | the first one installed, in this order |
| `--model <provider/id>` | The agent's model, e.g. `deepseek/deepseek-chat` | see below |
| `--agent-bin <path>` | The agent's binary | found on `PATH` |
| `--host <addr>` | Interface to listen on. Use your Tailscale IP to reach the host from anywhere, with a matching `--url`. | `127.0.0.1`, or `0.0.0.0` with `--lan` |
| `--port <n>` | Device link port | `8787` |
| `--url <ws-url>` | Address the phone uses, put in the pairing code | `ws://localhost:<port>`, or the LAN IP with `--lan` |
| `--home <dir>` | Where projects and pairings are kept | `~/.shapeshift` |
| `--project <dir>` | Serve only this folder, without switching projects | |
| `--max-fixes <n>` | Automatic fix rounds per change | `2` |
| `--no-precheck` | Skip the type check and test render | |
| `--no-qr` | Don't print the pairing QR code | |
| `--ignore-fingerprint` | Accept a Studio from a different build (for development) | |
| `--verbose` | Log the agent's streamed text | |

**Default model.** OpenCode uses the free `opencode/glm-5.3-flash-free`, or
`mistral/zai-glm-5-3-flash` when `MISTRAL_API_KEY` is set. The other agents use their own default.
