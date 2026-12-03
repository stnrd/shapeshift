---
title: How it works
description: The host, the agent and the Studio, and what happens to each change.
---

Shapeshift has two parts: the **host** on your computer and the **Studio** app on your phone.

## A change, step by step

1. You type a message in the Studio. It goes to the host over the device link.
2. The host hands it to your coding agent, which writes the app as plugins in a git repo.
3. The host compiles each plugin, type-checks it and renders it once in a test. If a check fails,
   the agent fixes it first (up to `--max-fixes` rounds).
4. The host commits the change as a **checkpoint** and sends the code to the Studio, which loads it
   and shows your app.

## Checkpoints

Every change is a git commit. In the Studio's **Checkpoints** tab you can go back to any earlier
one, or undo the last change from the chat.

## Projects

Each app is a project: its own folder, git history and data, kept in `~/.shapeshift`. Switch
between them from the host's terminal with `/project-list`, `/project-new`, `/project-open` and
`/project-rename`.

## Native features

Apps can use the camera, barcode scanning, web views and haptics. They share the Studio's
permissions: once you allow the camera, the apps you build can use it too.

## Reaching the host

The device link is plain WebSocket and meant for your own network. To reach the host from
anywhere, put it behind [Tailscale](https://tailscale.com) or a tunnel, and pass that address with
`--host` and `--url`.
