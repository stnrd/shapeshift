---
title: Export your app
description: Turn a project into a normal React Native app you can build and release yourself.
---

`shapeshift export` turns a [project](/guides/projects/) into a normal React Native app in a new git
repo. The result is yours: it has your app's code, without the Studio's chat, pairing or live
updates. Your project in Shapeshift stays as it is, so you can keep building there.

## Export

Run this in the `shapeshift` folder:

```sh
node packages/host/bin/shapeshift.js export --bundle-id com.example.recipes --out ~/recipes
```

It exports the project you have open, in the version your phone runs. Choose a folder outside the
`shapeshift` repo, or `pnpm install` won't install the app's packages.

The bundle id is your app's identity in the stores. Pick it with care: it can't change after the
first store upload.

| Option | What it does | Default |
|---|---|---|
| `--bundle-id <id>` | iOS bundle id, also used for Android. Required the first time. | |
| `--android-id <id>` | A separate Android application id. Needed when the bundle id has a `-`, which Android doesn't allow. | the bundle id |
| `--out <dir>` | A new or empty folder | `./<name>-export` |
| `--project <p>` | A project's number, id, name or folder | the one you have open |
| `--checkpoint <commit>` | Export an earlier [checkpoint](/guides/how-it-works/#checkpoints) | the latest |
| `--name <text>` | The name under the icon | the project's name |
| `--version <x.y>` | The version users see | `1.0` |
| `--build <n>` | The build number. The stores want a higher one for each upload. | `1` |
| `--team <id>` | Your Apple team id | pick it in Xcode |
| `--home <dir>` | Where projects are kept | `~/.shapeshift` |

The name, ids, version, build number and team are saved in the project's `shapeshift.json`, so you
only pass them again to change them. Undo doesn't touch them.

## Run it

You need [pnpm](https://pnpm.io), and Xcode with CocoaPods for iOS or the Android SDK for Android.

```sh
cd ~/recipes
pnpm install
cd ios && pod install && cd ..   # iOS only
pnpm start                       # Metro
pnpm ios                         # or: pnpm android
```

The app's `README.md` explains its folders.

## What is different from the Studio

- **Only what your app uses.** Native features your app doesn't use are left out, and so are their
  permissions.
- **It starts without data.** What you entered in the app in the Studio stays in the Studio.
- **Web requests need `https`.** On Android, release builds block plain `http`.

## Before you release it

- Replace the app icon: it is still the Studio's.
- iOS: choose your team in Xcode, under Signing & Capabilities.
- Android: make your own upload keystore. Until then release builds are signed with the debug key.

## Export again

Each export needs a new or empty folder, so changes you made in an earlier export are not carried
over.

When the export says that a folder "is not a plugin", your plugins share code from it. That code
comes from the checkpoint itself, so it can be newer than what your phone runs.
