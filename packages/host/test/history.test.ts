// The checkpoint list comes from git: one entry per turn that changed the plugins (fix rounds
// included), which one the app is on, and where undo goes. It survives host and app restarts,
// because git and the phone's store are the only places it lives. Scripted agent, no LLM.
import { ROOT } from '@shapeshift/protocol';
import { afterAll, beforeAll, expect, it } from 'vitest';
import type { AgentBackend, AgentEvent } from '../src/agent/backend.ts';
import { createChat, type Chat } from '../src/chat.ts';
import { createHost, type Host } from '../src/host.ts';
import { makeWorkspace, memoryStore, removeWorkspaces, startPhone, waitFor } from './helpers.ts';

const screen = (title: string) => `import { Text } from 'react-native'
function Home() { return <Text testID="title">${title}</Text> }
export default { name: 'home', inject: ['ui'], apply(ctx: any) { ctx.ui.screen('home', Home) } }`;

// Each prompt (turns and fix rounds alike): what the agent writes, and what it says.
type Step = { write?: string; reply: string };
const ws = makeWorkspace();
const steps: Step[] = [];
const backend: AgentBackend = {
  name: 'fake',
  files: { instructions: 'AGENTS.md', skills: '.claude/skills' },
  async createSession() {
    return { id: 'ses_h' };
  },
  async *prompt(): AsyncIterable<AgentEvent> {
    const step = steps.shift()!;
    if (step.write !== undefined) ws.write('home', step.write);
    yield { type: 'text', delta: step.reply };
    yield { type: 'turn-end', outcome: 'succeeded', lastMessageId: 'm' };
  },
  async fork() {
    return { id: 'ses_h2' };
  },
  async interrupt() {},
};

const store = memoryStore(); // the phone's storage; survives app restarts
let host: Host;
let chat: Chat;
let phone: ReturnType<typeof startPhone>;
const titles = () => host.history().checkpoints.map((c) => c.title);
const lastHistory = () => phone.histories.at(-1);

async function start() {
  host = await createHost({ dir: ws.dir });
  chat = createChat({ host, backend, deviceWaitMs: 200 });
  chat.attach();
}

beforeAll(async () => {
  await start();
  phone = startPhone({ healthMs: 50, store, rn: { Text: 'Text' } });
  const p = host.pairing();
  phone.client.connect(p.url, p.token);
  await waitFor(() => phone.client.status.state === 'connected');
});
afterAll(async () => {
  phone.stop();
  await host.close();
  removeWorkspaces();
});

it('a new app starts on the empty app with nothing to undo', () => {
  expect(host.history()).toMatchObject({ checkpoints: [], current: ROOT, undo: null });
  expect(lastHistory()).toMatchObject({ t: 'history', checkpoints: [], current: ROOT });
});

it('one checkpoint per change, fix rounds included, titled from the reply; a turn without changes adds none', async () => {
  steps.push({ write: screen('v1'), reply: 'Added a home screen. It says v1.' });
  await chat.send('make a home screen');
  steps.push({ write: 'export default {', reply: 'Made it v2.' }, { write: screen('v2'), reply: 'Fixed the syntax.' });
  const r = await chat.send('make it v2');
  expect(r).toMatchObject({ fixes: 1, summary: { title: 'Made it v2' } });
  steps.push({ reply: 'It says v2.' });
  await chat.send('what does it say?');

  const h = host.history();
  expect(titles()).toEqual(['Added a home screen', 'Made it v2']);
  expect(h.checkpoints[0]!.summary).toBe('It says v1');
  expect(h.checkpoints[1]!.id).toBe(r!.commit); // the end of the turn, after its fix round
  expect(h).toMatchObject({ current: r!.commit, undo: h.checkpoints[0]!.id });
  expect(await waitFor(() => lastHistory()?.current === r!.commit)).toBe(true);
  expect(lastHistory()!.checkpoints.map((c) => c.title)).toEqual(titles());
});

it('undo goes back over the whole change and says where the app is; undo again is redo', async () => {
  const [v1, v2] = host.history().checkpoints.map((c) => c.id);
  await chat.undo();
  expect(await waitFor(() => phone.title() === 'v1')).toBe(true);
  expect(host.history()).toMatchObject({ current: v1, undo: v2 });
  expect(lastHistory()).toMatchObject({ current: v1, undo: v2 });
  expect(phone.chat.findLast((m) => m.type === 'rolled-back')).toMatchObject({ current: v1, title: 'Added a home screen' });

  await chat.undo();
  expect(await waitFor(() => phone.title() === 'v2')).toBe(true);
  expect(host.history()).toMatchObject({ current: v2, undo: v1 });
});

it('after a host restart turn numbers carry on, and undo still undoes only the latest change', async () => {
  await host.close();
  await start();
  phone.client.connect(host.pairing().url);
  await waitFor(() => phone.client.status.state === 'connected');

  steps.push({ write: screen('v3'), reply: 'Made it v3.' });
  const r = await chat.send('make it v3');
  expect(r!.turn).toBe(4);
  expect(titles()).toEqual(['Added a home screen', 'Made it v2', 'Made it v3']);
  await chat.undo();
  expect(await waitFor(() => phone.title() === 'v2')).toBe(true);
  expect(host.history().current).toBe(host.history().checkpoints[1]!.id);
});

it('a change made after going back marks the ones it skipped over', async () => {
  steps.push({ write: screen('v2b'), reply: 'Made it v2b.' });
  await chat.send('make it v2b');
  expect(host.history().checkpoints.map((c) => [c.title, !!c.skipped])).toEqual([
    ['Added a home screen', false],
    ['Made it v2', false],
    ['Made it v3', true],
    ['Made it v2b', false],
  ]);
});

it('reset puts the app on the empty app; undo brings it back', async () => {
  chat.reset();
  expect(host.history()).toMatchObject({ current: ROOT, undo: host.history().checkpoints[3]!.id });
  await chat.undo();
  expect(await waitFor(() => phone.title() === 'v2b')).toBe(true);
});

it('an app restart shows the last checkpoint list before the host answers', async () => {
  const before = lastHistory()!;
  phone.stop();
  phone = startPhone({ healthMs: 50, store, rn: { Text: 'Text' } });
  await phone.client.boot();
  expect(phone.histories[0]).toEqual(before);
});

it('older checkpoints without a base: consecutive commits of one turn are one change', async () => {
  const old = makeWorkspace();
  const h = await createHost({ dir: old.dir });
  old.write('home', screen('a'));
  await h.checkpoint({ turn: 1, prompt: 'make a' });
  old.write('home', 'export default {');
  await h.checkpoint({ turn: 2, prompt: 'make b' });
  old.write('home', screen('b'));
  const fixed = await h.checkpoint({ turn: 2, prompt: 'make b (fix 1)' });
  expect(h.history().checkpoints.map((c) => [c.title, c.id])).toEqual([
    ['make a', expect.any(String)],
    ['make b', fixed.commit],
  ]);
  await h.close();
});
