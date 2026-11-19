---
title: How it works
description: The host, the agent and the Studio, and what happens to each change.
---

Shapeshift has two parts: the **host** on your computer and the **Studio** app on your phone.

The host gets your message from the phone and hands it to the agent, which writes the app as
plugins in a git repo. The host compiles each plugin, type-checks it, renders it once in a test,
and commits it as a checkpoint. Then it sends the code to the Studio, which loads it and shows
your app.

When a check fails, the agent fixes it before the change reaches the phone.

## Reaching the host

The device link is plain WebSocket and meant for your own network. To reach the host from
anywhere, put it behind [Tailscale](https://tailscale.com) or a tunnel.
