---
title: Commands
description: The commands you can type in the host's terminal or in the Studio's chat.
---

Type these in the terminal where the host runs. The ones marked **phone** also work in the Studio's
chat bar: type `/` to see them.

| Command | What it does | Phone |
|---|---|---|
| `/reset` | Start from scratch: remove every plugin. Undo brings them back. | yes |
| `/clear` | Clear the chat and start a new conversation. The plugins stay. | yes |
| `/pair` | Show a new pairing code. It works once, for five minutes. | |
| `/project-list` | List the projects. `*` marks the one being served. | yes |
| `/project-new <name>` | Make a new, empty project and switch to it. | yes |
| `/project-open <number\|name>` | Switch to a project. The phone switches with it. | yes |
| `/project-rename <number> <name>` | Rename a project. | yes |
| `/project-delete <number\|name>` | Delete a project, with its app data on your phones. | yes |
| `/unpair` | Forget the computer and delete the app data on this phone. | phone only |
| `/quit` | Stop the host. | |

The terminal also shows a numbered menu: `1` reset, `2` pair, `3` list projects, `0` quit.

## Files on your computer

Everything is in `~/.shapeshift` (change it with `--home`):

| Path | What it is |
|---|---|
| `projects.json` | The list of projects |
| `projects/<id>/` | One project: a git repo with its plugins |
| `devices.json` | The paired phones |

Delete one project with `/project-delete`. To remove every project and pairing, stop the host and run `pnpm reset:projects`.
