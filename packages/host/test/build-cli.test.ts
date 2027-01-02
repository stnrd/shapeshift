// shapeshift build: one component as text -> code an app runs. The engine's second user, so these
// run the real command in a child process, the way a person does.
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, expect, it } from 'vitest';

const BIN = fileURLToPath(new URL('../bin/shapeshift.js', import.meta.url));

const spec = {
  name: 'order-status',
  size: { width: 340, maxHeight: 420 },
  props: {
    type: 'object',
    properties: { title: { type: 'string' } },
    required: ['title'],
  },
  actions: { 'order.cancel': { type: 'object', properties: { reason: { type: 'string' } }, required: ['reason'] } },
  examples: [{ title: 'Shoes' }, { title: 'Hat' }],
};

const view = (body: string) => `import { Pressable, Text, View } from 'react-native'

export default function OrderStatus({ title, actions }: ViewProps) {
  return <View><Text>{title}</Text>${body}</View>
}
`;

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'shapeshift-build-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function write(name: string, content: string) {
  const path = join(dir, name);
  writeFileSync(path, content);
  return path;
}

/** The command as a person runs it: a child process, so exit codes and both streams are real. */
function build(args: string[]) {
  return new Promise<{ code: number | null; out: string; err: string }>((done) => {
    const child = spawn(process.execPath, [BIN, 'build', ...args], { cwd: dir });
    let out = '';
    let err = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (err += d));
    child.on('close', (code) => done({ code, out, err }));
  });
}

it('compiles a view and writes the code where it is asked', async () => {
  const file = write('order-status.tsx', view(''));
  const r = await build([file, '--out', 'order-status.js', '--no-check']);
  expect(r.code).toBe(0);
  expect(r.err).toBe('');
  expect(r.out).toMatch(/^wrote order-status\.js \(\d+ bytes\)/);
  expect(readFileSync(join(dir, 'order-status.js'), 'utf8')).toContain('order-status');
});

it('puts the code on stdout when no file is named, so it can be piped', async () => {
  const file = write('plain.tsx', `import { Text } from 'react-native'
export default function Hello() {
  return <Text>Hello</Text>
}
`);
  const r = await build([file, '--no-check']);
  expect(r.code).toBe(0);
  expect(r.out).toContain('Hello'); // the component is in the code
  expect(r.err).toBe('');
});

it('checks against the spec: a name that is not a prop is a problem, and nothing is written', async () => {
  const file = write('order-status.tsx', view(`{price}`));
  const specFile = write('order-status.json', JSON.stringify(spec));
  const r = await build([file, '--spec', specFile, '--out', 'out.js']);
  expect(r.code).toBe(1);
  expect(r.out).toBe('');
  expect(r.err).toContain('TS2304'); // Cannot find name 'price'
  expect(r.err).toContain(file); // the person's own path, not the engine's temporary name
  expect(existsSync(join(dir, 'out.js'))).toBe(false);
});

it('renders every example and hands the actions it calls to the app', async () => {
  const file = write('order-status.tsx', view(`<Pressable onPress={() => actions['order.cancel']({ reason: 'late' })}><Text>Cancel</Text></Pressable>`));
  const specFile = write('order-status.json', JSON.stringify(spec));
  const r = await build([file, '--spec', specFile, '--json']);
  expect(r.code).toBe(0);
  const result = JSON.parse(r.out) as { ok: boolean; name: string; screens: Record<string, string>; actionCalls: { name: string; input: unknown }[] };
  expect(result.ok).toBe(true);
  expect(result.name).toBe('order-status');
  // Two examples, each before and after the button is pressed.
  expect(Object.keys(result.screens)).toEqual(['example 1', 'example 1 (after interactions)', 'example 2', 'example 2 (after interactions)']);
  expect(result.screens['example 1']).toBe('Shoes Cancel');
  expect(result.actionCalls).toEqual([
    { name: 'order.cancel', input: { reason: 'late' } },
    { name: 'order.cancel', input: { reason: 'late' } },
  ]);
}, 180_000);

it('refuses a spec of its own making, and one it cannot read', async () => {
  const file = write('order-status.tsx', view(''));
  const broken = write('broken.json', JSON.stringify({ ...spec, examples: [] }));
  const r = await build([file, '--spec', broken, '--no-check']);
  expect(r.code).toBe(1);
  expect(r.err).toContain('add at least one example');

  const missing = await build([file, '--spec', join(dir, 'nope.json'), '--no-check']);
  expect(missing.code).toBe(1);
  expect(missing.err).toContain('can not read');
});

it('says what it does when asked for help, and wants a file', async () => {
  const help = await build(['--help']);
  expect(help.code).toBe(0);
  expect(help.out).toContain('Usage: shapeshift build <file.tsx>');

  const none = await build([]);
  expect(none.code).toBe(1);
  expect(none.err).toContain('name one file');
});
