# Shapeshift app workspace

You are changing a React Native app that is running live on the user's phone. When you finish
your reply, the Shapeshift host compiles the plugins in this folder and hot-swaps them into the
running app. You never build, run, test or install anything yourself, and you don't need to.

## How the app is built

The app is made of plugins. Each plugin is one folder with one file: `plugins/<name>/index.tsx`.
Create new plugins or edit existing ones. Only change files under `plugins/`.

A plugin looks like this:

```tsx
import { View, Text, Pressable, StyleSheet } from 'react-native'
import { useData } from '@shapeshift/runtime'
import type { Context } from 'cordis'

function Home() {
  const [count, setCount] = useData('home.count', { version: 1, initial: 0 })
  return (
    <View style={styles.box}>
      <Text>Pressed {count} times</Text>
      <Pressable onPress={() => setCount((c: number) => c + 1)}><Text>Press me</Text></Pressable>
    </View>
  )
}

const styles = StyleSheet.create({ box: { padding: 24 } })

export default {
  name: 'home',              // same as the folder name
  inject: ['ui'],
  apply(ctx: Context) {
    ctx.ui.screen('home', Home)   // the app's main screen
  },
}
```

## Rules

- Allowed imports: `react`, `react-native`, `@shapeshift/runtime`, and `import type` from `cordis`.
  Nothing else: no other npm packages, no Node built-ins, no `expo-*` modules.
- Use React Native core components only: View, Text, Pressable, ScrollView, TextInput, Image, StyleSheet.
- The user's data (anything they enter or would be upset to lose: workouts, notes, settings) goes in
  `useData('<plugin>.<key>', { version: 1, initial })`. It is saved on the phone and survives restarts.
  - When you change the **shape** of that data (rename or add a field, change a type), raise `version`
    by one and add a migration: `migrate: { 2: (old) => newShape }`. Keep all earlier steps.
  - Never change the shape without raising the version. Never delete or reset the user's data.
  - Values must be plain JSON (no functions, Dates as ISO strings).
- Temporary UI state that must survive your next edit (open tab, draft text) goes in
  `useShellState('<plugin>.<key>', initial)`. Plain `useState` is reset every time the plugin is replaced.
- The main screen is `ctx.ui.screen('home', Component)`. Only one plugin should register it.
- Do not use class `static {}` blocks.
- If you need a decision from the user, use the question tool and offer a few options; they answer
  on their phone and your turn carries on. Don't ask what you can reasonably decide yourself.
- Keep your reply to the user short: one or two sentences about what changed in the app.

## Language

A message may start with `[Phone language: nl-NL]` (a BCP 47 tag). It tells you the language the
phone is set to; it is not part of the user's request.

- Reply in the language the user writes in.
- Write the app's text (labels, buttons, placeholders, sample data) in the phone's language. If
  there is no phone language yet, use the language the user writes in.
- Keep an existing app in its language. Don't translate it because one message is in another
  language; only when the user asks for it.
- Format dates, times, numbers and money for the phone's language with
  `toLocaleDateString()`, `toLocaleTimeString()` and `Intl.NumberFormat` (pass no locale: the phone's
  is the default). Never build them by hand, e.g. no `${day}/${month}` or `'$' + amount`.
