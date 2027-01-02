---
title: Build one view
description: Compile and check a single component on its own, outside a project.
---

```sh
shapeshift build <file.tsx> [options]
```

Builds one component on its own and checks it: a type check against the view's props, then a
render of every example. Nothing else runs: no project, no git history, no agent, no phone.

The code goes to **stdout**, so it can be piped. Problems go to **stderr**, and the exit code is
`1`, so a script can stop on them.

```sh
shapeshift build order-status.tsx --spec order-status.json --out order-status.js
```

| Option | What it does | Default |
|---|---|---|
| `--spec <file>` | The view as JSON: `name`, `description`, `size`, `props`, `actions`, `examples` | no props, no actions |
| `--name <name>` | The name an app asks for it by | the spec's `name`, or the file's |
| `--out <file>` | Write the code to this file instead of stdout | stdout |
| `--no-check` | Compile only: no type check, no test render | off |
| `--timeout <ms>` | How long the test render may take | `5000` |
| `--json` | The whole result as JSON, on stdout | off |

## The spec

The spec says what the app gives the view and what the view may do. It is the same `ViewSpec` the
chat path uses, so a view compiled here runs in the Studio unchanged.

```json title="order-status.json"
{
  "name": "order-status",
  "size": { "width": 340, "maxHeight": 420 },
  "props": {
    "type": "object",
    "properties": { "title": { "type": "string" } },
    "required": ["title"]
  },
  "actions": {
    "order.cancel": {
      "type": "object",
      "properties": { "reason": { "type": "string" } },
      "required": ["reason"]
    }
  },
  "examples": [{ "title": "Shoes" }, { "title": "Hat" }]
}
```

Every example is rendered once, and once more after every button in it is pressed. `--json` shows
what the render saw:

```json
{
  "ok": true,
  "name": "order-status",
  "problems": [],
  "screens": {
    "example 1": "Shoes",
    "example 1 (after interactions)": "Shoes"
  },
  "actionCalls": [],
  "ms": { "total": 340, "compile": 60, "types": 180, "render": 100 }
}
```

## The component

One default export. Its props are the global `ViewProps`, which already exists: don't declare or
import it, and never name the component `View` or `Text` — those are react-native imports in the
same file.

```tsx title="order-status.tsx"
import { Pressable, Text, View } from 'react-native'

export default function OrderStatus({ title, actions }: ViewProps) {
  return (
    <View>
      <Text>{title}</Text>
      <Pressable onPress={() => actions['order.cancel']({ reason: 'late' })}>
        <Text>Cancel</Text>
      </Pressable>
    </View>
  )
}
```

## What it runs in

Today the component is rendered by the Studio's shell, which is the React Native target: the same
runtime that runs an app on your phone. An app that embeds views with **its own** components and
actions needs its own target; that is not built yet.

## Limits

- The pre-check is not a sandbox: it runs the component in a worker in this process. Your own code,
  not someone else's.
- A view cannot navigate, use a modal, or reach the network.
