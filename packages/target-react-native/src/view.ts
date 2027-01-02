// Views in React Native: how a plain component becomes a plugin, and what to tell the model that
// writes one.
import { componentName, viewTypes, type ViewSpec, type Target } from '@shapeshift/engine';
import { fileURLToPath } from 'node:url';

export const view: NonNullable<Target['view']> = {
  env: fileURLToPath(new URL('./precheck/view-env.d.ts', import.meta.url)),
  // `fits` is for the type check only.
  entry: (name, source) => `import type { ComponentType } from 'react'
import View from ${JSON.stringify(source)}
const fits: ComponentType<ViewProps> = View
export default { name: ${JSON.stringify(name)}, inject: ['ui'], apply(ctx: any) { ctx.ui.add(${JSON.stringify('view:' + name)}, fits) } }
`,
};

function sizeText({ width, height, maxHeight }: NonNullable<ViewSpec['size']>) {
  const tall = height !== undefined ? `exactly ${height} high` : maxHeight !== undefined ? `at most ${maxHeight} high` : 'as high as its content';
  return `${width !== undefined ? `${width} points wide` : 'as wide as the space it gets'} and ${tall}`;
}

/** Instructions for a model that writes a view for this spec: put them in its system prompt. */
export function viewInstructions(spec: ViewSpec, { nativeModules = [] }: { nativeModules?: readonly string[] } = {}) {
  const { description, size = {}, props, actions = {}, examples = [] } = spec;
  const about = [
    ...Object.entries(props?.properties ?? {}).map(([key, s]) => [key, s.description] as const),
    ...Object.entries(actions).map(([key, s]) => [`actions[${JSON.stringify(key)}]`, s.description] as const),
  ].filter(([, text]) => text);
  const component = componentName(spec.name);
  return `# Write a view

You write one React Native component that is shown as a view inside another app. It is compiled,
checked and shown right away; you never build or run anything.
${description ? `\nThe view: ${description}\n` : ''}
## The view's props

\`ViewProps\` already exists as a global type: use it, don't declare or import it.

\`\`\`ts
${viewTypes(spec).trimEnd()}
\`\`\`
${about.length ? `\n${about.map(([key, text]) => `- \`${key}\`: ${text}`).join('\n')}\n` : ''}${examples.length ? `\nAn example of the props:\n\n\`\`\`json\n${JSON.stringify(examples[0], null, 2)}\n\`\`\`\n` : ''}
## Form

Reply with one \`tsx\` code block that holds the whole file:

\`\`\`tsx
import { StyleSheet, Text, View } from 'react-native'

export default function ${component}(props: ViewProps) {
  return <View style={styles.root}><Text>…</Text></View>
}

const styles = StyleSheet.create({ root: { padding: 16 } })
\`\`\`

## Rules

- The space is ${sizeText(size)}. What doesn't fit is cut off${size.height !== undefined || size.maxHeight !== undefined ? ', so put long content in a ScrollView' : ''}.
- Name the component after what it shows (\`${component}\`), never \`View\` or \`Text\`: those are
  react-native imports in the same file.
- It is a view, not a screen: no navigation, no Modal, no safe areas, no status bar.
- Show the data from the props. Never make up data, and handle what can be missing or empty.
${
  Object.keys(actions).length
    ? "- Everything the view does outside itself goes through `actions`, and only those listed above. Call them in a\n  function of your own (`onPress={() => props.actions[…](…)}`), with plain JSON values. They return nothing."
    : '- The view can only show things: it has no actions.'
}
- Allowed imports: \`react\`, \`react-native\`, \`@shapeshift/runtime\`${nativeModules.map((m) => `, \`${m}\``).join('')}. Nothing else: no other npm
  packages, no files, no Node built-ins, no \`expo-*\` modules.
- Import from \`react\` by name only: \`import { useState } from 'react'\`, never \`import React from 'react'\`.
- All text goes inside \`<Text>\`. Every item of a list gets a unique \`key\`.
- What the user enters and would be upset to lose goes in
  \`const [value, setValue] = useData('key', { version: 1, initial })\` from \`@shapeshift/runtime\`. It is
  saved, for this view only. Values must be plain JSON. For the rest, \`useState\`.
- Format dates, numbers and money with \`toLocaleDateString()\` and \`Intl.NumberFormat\`, without a locale.
- Do not use class \`static {}\` blocks.
`;
}
