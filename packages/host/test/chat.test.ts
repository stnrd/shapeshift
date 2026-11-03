// The chat bridge with a scripted agent (no LLM): the automatic fix loop for compile errors and for
// crashes on the phone, and one checkpoint per agent round. Ported from the spike's test/chat-fake.mjs.
import { afterAll, beforeAll, expect, it } from 'vitest';
import { createChat } from '../src/chat.ts';
import { createHost, type Host } from '../src/host.ts';
import { fakeBackend, makeWorkspace, quietConsoleError, removeWorkspaces, sleep, startPhone, waitFor } from './helpers.ts';

const screen = (title: string, extra = '') => `import { Text } from 'react-native'
${extra}
function Home() { return <Text>${title}</Text> }
export default { name: 'home', inject: ['ui'], apply(ctx: any) { ctx.ui.screen('home', Home) } }`;

const ws = makeWorkspace();
const write = (src: string) => () => ws.write('home', src);
const backend = fakeBackend(
  [
    write(screen('v1')), // turn 1: fine
    write(screen('v2', "import x from 'left-pad-not-installed'\nconsole.log(x)")), // turn 2: compile error
    write(screen('v2')), //   fix 1: fine
    write(`import { Text } from 'react-native'
function Home(): any { throw new Error('undefined is not an object (evaluating items.length)') }
export default { name: 'home', inject: ['ui'], apply(ctx: any) { ctx.ui.screen('home', Home) } }`), // turn 3: crashes on the phone
    write(screen('v3')), //   fix 1: fine
  ],
  { tool: true },
);

let host: Host;
let chat: ReturnType<typeof createChat>;
let phone: ReturnType<typeof startPhone>;
let restore: () => void;

beforeAll(async () => {
  restore = quietConsoleError(/items\.length|The above error|deprecated/);
  host = await createHost({ dir: ws.dir });
  chat = createChat({ host, backend, deviceWaitMs: 1500 });
  phone = startPhone({ healthMs: 200, rn: { Text: 'Text' } });
  const p = host.pairing();
  phone.client.connect(p.url, p.token);
  await waitFor(() => phone.client.status.state === 'connected');
});
afterAll(async () => {
  phone.stop();
  await host.close();
  restore();
  removeWorkspaces();
});

it('turn 1: no fixes needed, the phone shows v1', async () => {
  const r = await chat.send('make v1');
  await sleep(100);
  expect(r?.fixes).toBe(0);
  expect(phone.text()).toContain('v1');
});

it('turn 2: the compile error goes back to the agent, fixed in one round', async () => {
  const r = await chat.send('make v2');
  await sleep(100);
  expect(r?.fixes).toBe(1);
  expect(r?.errors).toEqual({});
  expect(phone.text()).toContain('v2');
  expect(backend.prompts[2]).toMatch(/compiler rejected it/);
  expect(backend.prompts[2]).toMatch(/left-pad-not-installed/);
});

it('turn 3: the crash on the phone goes back to the agent with the error, fixed', async () => {
  const r = await chat.send('make v3');
  await sleep(100);
  expect(r?.fixes).toBe(1);
  expect(phone.text()).toContain('v3');
  expect(backend.prompts[4]).toMatch(/crashed on the phone/);
  expect(backend.prompts[4]).toMatch(/items\.length/);
});

it('every agent round is its own checkpoint', () => {
  expect(host.checkpoints().filter((c) => c.turn)).toHaveLength(5);
});

it('the phone saw the turn in its chat, numbered in order', () => {
  const seqs = phone.chat.map((m) => m.seq!);
  expect(seqs).toEqual([...seqs].sort((a, b) => a - b));
  expect(phone.chat.filter((m) => m.type === 'turn-end')).toHaveLength(3);
  expect(phone.chat.some((m) => m.type === 'tool' && m.path === 'plugins/home/index.tsx')).toBe(true);
});
