---
title: Host options
description: Every option of pnpm serve.
---

```sh
pnpm serve [options]
```

| Option | What it does | Default |
|---|---|---|
| `--agent <name>` | The coding agent: `opencode`, `claude`, `codex`, `pi` or `vibe` | `opencode` |
| `--model <provider/id>` | The agent's model, e.g. `deepseek/deepseek-chat` | the agent's default |
| `--agent-bin <path>` | The agent's binary | found on `PATH` |
| `--host <addr>` | Interface to listen on. Use `0.0.0.0` or your Tailscale IP for a phone | `127.0.0.1` |
| `--port <n>` | Device link port | `8787` |
| `--url <ws-url>` | Address the phone uses, put in the pairing code | `ws://localhost:<port>` |
| `--home <dir>` | Where projects and pairings are kept | `~/.shapeshift` |
| `--project <dir>` | Serve only this project, no switching | |
| `--max-fixes <n>` | Automatic fix rounds per change | `2` |
| `--no-precheck` | Skip the type check and test render | |
| `--no-qr` | Don't print the pairing QR code | |
| `--verbose` | Log the agent's streamed text | |

With OpenCode and no `--model`, the host uses a free model, or a Mistral model when
`MISTRAL_API_KEY` is set.
