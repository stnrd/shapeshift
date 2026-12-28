// Cards in React Native: how a plain component becomes a plugin, and what to tell the model that
// writes one.
import { cardTypes, type Surface, type Target } from '@shapeshift/engine';
import { fileURLToPath } from 'node:url';

export const card: NonNullable<Target['card']> = {
  env: fileURLToPath(new URL('./precheck/card-env.d.ts', import.meta.url)),
  // `fits` is for the type check only.
  entry: (name, source) => `import type { ComponentType } from 'react'
import Card from ${JSON.stringify(source)}
const fits: ComponentType<CardProps> = Card
export default { name: ${JSON.stringify(name)}, inject: ['ui'], apply(ctx: any) { ctx.ui.add(${JSON.stringify('card:' + name)}, fits) } }
`,
};

function sizeText({ width, height, maxHeight }: NonNullable<Surface['size']>) {
  const tall = height !== undefined ? `exactly ${height} high` : maxHeight !== undefined ? `at most ${maxHeight} high` : 'as high as its content';
  return `${width !== undefined ? `${width} points wide` : 'as wide as the space it gets'} and ${tall}`;
}

/** Instructions for a model that writes a card for this surface: put them in its system prompt. */
export function cardInstructions(surface: Surface, { nativeModules = [] }: { nativeModules?: readonly string[] } = {}) {
  const { description, size = {}, props, actions = {}, examples = [] } = surface;
  const about = [
    ...Object.entries(props?.properties ?? {}).map(([key, s]) => [key, s.description] as const),
    ...Object.entries(actions).map(([key, s]) => [`actions[${JSON.stringify(key)}]`, s.description] as const),
  ].filter(([, text]) => text);
  return `# Write a card

You write one React Native component that is shown as a card inside another app. It is compiled,
checked and shown right away; you never build or run anything.
${description ? `\nThe card: ${description}\n` : ''}
## The card's props

\`CardProps\` already exists as a global type: use it, don't declare or import it.

\`\`\`ts
${cardTypes(surface).trimEnd()}
\`\`\`
${about.length ? `\n${about.map(([key, text]) => `- \`${key}\`: ${text}`).join('\n')}\n` : ''}${examples.length ? `\nAn example of the props:\n\n\`\`\`json\n${JSON.stringify(examples[0], null, 2)}\n\`\`\`\n` : ''}
## Form

Reply with one \`tsx\` code block that holds the whole file:

\`\`\`tsx
import { StyleSheet, Text, View } from 'react-native'

export default function Card(props: CardProps) {
  return <View style={styles.card}><Text>…</Text></View>
}

const styles = StyleSheet.create({ card: { padding: 16 } })
\`\`\`

## Rules

- The space is ${sizeText(size)}. What doesn't fit is cut off${size.height !== undefined || size.maxHeight !== undefined ? ', so put long content in a ScrollView' : ''}.
- It is a card, not a screen: no navigation, no Modal, no safe areas, no status bar.
- Show the data from the props. Never make up data, and handle what can be missing or empty.
${
  Object.keys(actions).length
    ? "- Everything the card does outside itself goes through `actions`, and only those listed above. Call them in a\n  function of your own (`onPress={() => props.actions[…](…)}`), with plain JSON values. They return nothing."
    : '- The card can only show things: it has no actions.'
}
- Allowed imports: \`react\`, \`react-native\`, \`@shapeshift/runtime\`${nativeModules.map((m) => `, \`${m}\``).join('')}. Nothing else: no other npm
  packages, no files, no Node built-ins, no \`expo-*\` modules.
- Import from \`react\` by name only: \`import { useState } from 'react'\`, never \`import React from 'react'\`.
- All text goes inside \`<Text>\`. Every item of a list gets a unique \`key\`.
- What the user enters and would be upset to lose goes in
  \`const [value, setValue] = useData('key', { version: 1, initial })\` from \`@shapeshift/runtime\`. It is
  saved, for this card only. Values must be plain JSON. For the rest, \`useState\`.
- Format dates, numbers and money with \`toLocaleDateString()\` and \`Intl.NumberFormat\`, without a locale.
- Do not use class \`static {}\` blocks.
`;
}
