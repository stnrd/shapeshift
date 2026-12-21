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

Every change is a git commit. Tap **Undo** in the chat to undo the last change, or open the
**Checkpoints** tab to go back to any earlier one. Your app's data stays when you go back.

## Your app's data

What you enter in your app (notes, scores, settings) is saved on the phone and survives restarts
and new versions of the app.

## Projects

Each app is a [project](/guides/projects/) with its own code, checkpoints, chat and data. The host
serves one project at a time and the phone follows it.

## Native features

Apps can use the camera, barcode scanning, web views, haptics, SVG graphics, smooth animations and
gestures like swiping and pinching. They share the Studio's permissions: once you allow the camera,
the apps you build can use it too.

## Your own app

When an app is ready to stand on its own, [export it](/guides/export/) as a normal React Native
project.

## Reaching the host

The device link is plain WebSocket, meant for your own network. To reach the host from anywhere,
put it behind [Tailscale](https://tailscale.com) or a tunnel and pass that address with `--host`
and `--url`.
