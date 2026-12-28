// buildCard() with React Native: one component as text, checked against a surface.
import { readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { beforeAll, describe, expect, it } from 'vitest';
import { createEngine, type CardOptions, type Surface } from '@shapeshift/engine';
import { cardInstructions, reactNative } from '../src/index.ts';
import { NATIVE_MODULES } from '../src/native.ts';

const engine = createEngine({ target: reactNative });
const surface: Surface = {
  name: 'order-status',
  description: 'Where an order is.',
  size: { width: 340, maxHeight: 420 },
  props: {
    type: 'object',
    properties: {
      title: { type: 'string', description: 'What was ordered' },
      steps: { type: 'array', items: { type: 'object', properties: { id: { type: 'string' }, done: { type: 'boolean' } }, required: ['id', 'done'] } },
      note: { type: 'string' },
    },
    required: ['title', 'steps'],
  },
  actions: { 'order.cancel': { type: 'object', properties: { reason: { type: 'string' } }, required: ['reason'], description: 'Cancel the order' } },
  examples: [
    { title: 'Shoes', steps: [{ id: 'packed', done: true }], note: 'By the door' },
    { title: 'Hat', steps: [] },
  ],
};
const card = (body: string, more = '') => `import { Pressable, Text, View } from 'react-native'
import { useData } from '@shapeshift/runtime'
${more}
export default function Card({ title, steps, note, actions }: CardProps) {
  const [n, setN] = useData('n', { version: 1, initial: 0 })
  return <View>${body}</View>
}
`;
const GOOD = card(`
    <Text>{title} {n}</Text>
    {steps.map((s) => <Text key={s.id}>{s.id}</Text>)}
    <Pressable onPress={() => { setN((x) => x + 1); actions['order.cancel']({ reason: 'late' }) }}><Text>Cancel</Text></Pressable>
  `);
const build = (source: string, options: Partial<CardOptions> = {}) => engine.buildCard({ name: 'order', source, surface, ...options });
const kinds = async (source: string, options?: Partial<CardOptions>) => (await build(source, options)).problems.map((p) => [p.kind, p.code ?? p.slot ?? p.module, p.line]);

beforeAll(() => engine.prepare(), 120_000);

it('compiles a component and tries it with every example, each with data of its own', async () => {
  const r = await build(GOOD);
  expect(r.problems).toEqual([]);
  expect(r.ok).toBe(true);
  expect(r.screens).toEqual({
    'example 1': 'Shoes 0 packed Cancel',
    'example 1 (after interactions)': 'Shoes 1 packed Cancel',
    'example 2': 'Hat 0 Cancel',
    'example 2 (after interactions)': 'Hat 1 Cancel',
  });
  expect(r.actionCalls).toEqual([
    { name: 'order.cancel', input: { reason: 'late' } },
    { name: 'order.cancel', input: { reason: 'late' } },
  ]);
});

it('gives the same source the same code, without a trace of this computer', async () => {
  const native = { nativeManifest: NATIVE_MODULES, check: false };
  const worklet = card('<Text>{title}</Text>', "import { useAnimatedStyle } from 'react-native-reanimated'\nexport const useFade = () => useAnimatedStyle(() => ({ opacity: 1 }))");
  for (const source of [GOOD, worklet]) {
    const [a, b] = [await build(source, native), await build('```tsx\n' + source + '```\n', native)];
    expect(a.problems).toEqual([]);
    expect(a.card!.hash).toBe(b.card!.hash);
    expect(a.card!.code + a.card!.map).not.toContain('shapeshift-card-');
  }
  expect(readdirSync(tmpdir()).filter((f) => f.startsWith('shapeshift-card-'))).toEqual([]);
});

describe('finds', () => {
  it.each<[string, string, unknown[]]>([
    ['a crash with one of the examples', card('<Text>{title}</Text><Text>{steps[0]!.id}</Text>'), [['render', 'example 2', undefined]]],
    ['a prop that can be missing', card('<Text>{note.length}</Text>'), [['type', 'TS18048', 6], ['render', 'example 2', undefined]]],
    ['a prop that does not exist', card('<Text>{title}</Text>').replace('note,', 'price,'), [['type', 'TS2339', 4]]],
    ['an action that does not exist', card(`<Pressable onPress={() => actions['order.pay']()}><Text>Pay</Text></Pressable>`), [['handler', 'example 1', undefined]]],
    ['the wrong input for an action', card(`<Pressable onPress={() => actions['order.cancel']({ reason: 1 })}><Text>x</Text></Pressable>`), [['type', 'TS2322', 6]]],
    ['input that is not JSON', card(`<Pressable onPress={() => actions['order.cancel']((() => 1) as any)}><Text>x</Text></Pressable>`), [['action', 'example 1', undefined]]],
    ['a component that wants other props', 'export default function Card(p: { price: number }) { return null }', [['type', 'TS2322', undefined], ['empty', 'example 1', undefined], ['empty', 'example 2', undefined]]],
    ['navigation, which a card does not have', card('<Text>{title}</Text>', "import { useNavigation } from '@shapeshift/runtime'\nexport const x = useNavigation"), [['type', 'TS2305', 3]]],
    ['a missing default export', 'export function Card() { return null }', [['no-default', undefined, undefined]]],
    ['a syntax error', 'export default function Card() { return <View> }', [['syntax', undefined, 1]]],
    ['a file of this computer', "import x from '/etc/hostname'\nimport y from '../secret.json'\nexport default () => x + y", [['file-import', '/etc/hostname', undefined], ['file-import', '../secret.json', undefined]]],
    ['a package', "import x from 'lodash'\nexport default () => x", [['not-installed', 'lodash', undefined]]],
  ])('%s', async (_, source, expected) => expect(await kinds(source)).toEqual(expected));

  it('an endless loop', async () => expect(await kinds(card('<Text>{(() => { for (;;) {} })()}</Text>'), { timeoutMs: 1500 })).toEqual([['timeout', undefined, undefined]]));
});

it('reports problems without the temporary folder', async () => {
  for (const source of ["import x from 'lodash'\nexport default () => x", 'export default function Card() { return <View> }', 'export default 3']) {
    const { problems } = await build(source);
    expect(problems.length).toBeGreaterThan(0);
    expect(JSON.stringify(problems)).not.toMatch(/tmp|index\.tsx/);
  }
});

it('refuses a wrong surface: the card can not fix that', async () => {
  await expect(build(GOOD, { surface: { ...surface, examples: [] } })).rejects.toThrow('Surface "order-status"');
});

it('writes instructions that match the surface', async () => {
  const text = cardInstructions(surface, { nativeModules: ['react-native-svg'] });
  expect(text).toContain('340 points wide and at most 420 high');
  expect(text).toContain('"steps": (({ "id": (string); "done": (boolean) })[])');
  expect(text).toContain('- `actions["order.cancel"]`: Cancel the order');
  expect(text).toContain('`react-native-svg`');
  expect(cardInstructions({ name: 'plain' })).toContain('it has no actions');
  // The form it asks for passes the checks.
  const example = /```tsx\n[\s\S]*?```/.exec(text)![0];
  expect((await build(example)).problems).toEqual([]);
});
