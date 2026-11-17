// The user stops a running turn from the phone: the agent is interrupted, no fix rounds follow, and
// what it changed so far is kept as a checkpoint that undo takes back. Scripted agent, no LLM.
import type { Question } from '@shapeshift/protocol';
import { afterAll, beforeAll, expect, it } from 'vitest';
import type { AgentBackend, AgentEvent } from '../src/agent/backend.ts';
import { createChat } from '../src/chat.ts';
import { createHost, type Host } from '../src/host.ts';
import { makeWorkspace, removeWorkspaces, startPhone, waitFor } from './helpers.ts';

const screen = (title: string) => `import { Text } from 'react-native'
function Home() { return <Text>${title}</Text> }
export default { name: 'home', inject: ['ui'], apply(ctx: any) { ctx.ui.screen('home', Home) } }`;
const broken = `import x from 'left-pad-not-installed'\nconsole.log(x)\n${screen('broken')}`;

const colour: Question = { id: 'frm_colour', title: 'Colour', fields: [{ key: 'q0', type: 'string' }] };

// Each prompt: write something, then (optionally) ask, then wait until interrupted.
type Step = { write?: string; ask?: Question; hang?: boolean };
const ws = makeWorkspace();
const steps: Step[] = [
  { write: screen('v1') }, // turn 1: a normal change
  { write: broken, hang: true }, // turn 2: writes code that doesn't compile, stopped: no fix round
  { ask: colour, hang: true }, // turn 3: stopped while waiting on a question
];
const prompts: string[] = [];
const dismissed: string[] = [];
let interrupts = 0;
let wake: (() => void) | null = null;
let n = 0;

const backend: AgentBackend = {
  name: 'fake',
  files: { instructions: 'AGENTS.md', skills: '.claude/skills' },
  async createSession() {
    return { id: 'ses_stop' };
  },
  async *prompt(_sid, text): AsyncIterable<AgentEvent> {
    prompts.push(text);
    const step = steps[n++] ?? {};
    if (step.write) {
      ws.write('home', step.write);
      yield { type: 'tool', status: 'called', name: 'write', edits: true, path: 'plugins/home/index.tsx' };
    }
    if (step.ask) yield { type: 'question', question: step.ask };
    if (step.hang) {
      yield { type: 'text', delta: 'working on it' };
      await new Promise<void>((r) => (wake = r));
      yield { type: 'turn-end', outcome: 'interrupted', lastMessageId: 'm' + n };
      return;
    }
    yield { type: 'text', delta: 'done' };
    yield { type: 'turn-end', outcome: 'succeeded', lastMessageId: 'm' + n };
  },
  async interrupt() {
    interrupts++;
    wake?.();
    wake = null;
  },
  async answer() {},
  async dismiss(_sid, id) {
    dismissed.push(id);
  },
  async fork() {
    return { id: 'ses_stop2' };
  },
};

let host: Host;
let chat: ReturnType<typeof createChat>;
let phone: ReturnType<typeof startPhone>;
const events = (type: string) => phone.chat.filter((m) => m.type === type);

beforeAll(async () => {
  host = await createHost({ dir: ws.dir });
  chat = createChat({ host, backend, deviceWaitMs: 300 });
  chat.attach();
  phone = startPhone({ healthMs: 100, rn: { Text: 'Text' } });
  const p = host.pairing();
  phone.client.connect(p.url, p.token);
  await waitFor(() => phone.client.status.state === 'connected');
});
afterAll(async () => {
  phone.stop();
  await host.close();
  removeWorkspaces();
});

it('stopping with no turn running does nothing', async () => {
  expect(await chat.stop()).toBe(false);
  const r = await chat.send('make v1');
  expect(r).toMatchObject({ outcome: 'succeeded', changed: true });
  expect(r?.stopped).toBeUndefined();
  expect(await waitFor(() => phone.text().includes('v1'))).toBe(true);
});

it('stop from the phone interrupts the agent, and no fix round follows', async () => {
  const turn = chat.send('break it');
  expect(await waitFor(() => events('text').some((e) => e.delta === 'working on it'))).toBe(true);
  phone.client.stop();
  const r = await turn;
  expect(interrupts).toBe(1);
  expect(r).toMatchObject({ outcome: 'interrupted', stopped: true, fixes: 0 });
  expect(Object.keys(r!.errors)).toEqual(['home']); // the half-done code didn't compile: the phone keeps v1
  expect(prompts).toHaveLength(2); // no "Your last change did not work" round
  expect(events('status').some((e) => e.phase === 'stopping')).toBe(true);
  expect(await waitFor(() => events('turn-end').at(-1)?.stopped === true)).toBe(true);
  expect(phone.text()).toContain('v1');
  expect(host.busy).toBe(false);
});

it('stop while the agent waits on a question drops the question', async () => {
  const turn = chat.send('ask me');
  expect(await waitFor(() => events('question').length === 1)).toBe(true);
  expect(await chat.stop()).toBe(true);
  const r = await turn;
  expect(dismissed).toEqual(['frm_colour']);
  expect(events('answered').at(-1)).toMatchObject({ id: 'frm_colour', cancelled: true });
  expect(r).toMatchObject({ outcome: 'interrupted', stopped: true });
});

it('the next message runs normally', async () => {
  steps.push({ write: screen('v4') });
  const r = await chat.send('make v4');
  expect(r).toMatchObject({ outcome: 'succeeded' });
  expect(r?.stopped).toBeUndefined();
  expect(await waitFor(() => phone.text().includes('v4'))).toBe(true);
});

it('a detached chat no longer handles stop (the host switched workspaces)', async () => {
  chat.detach();
  expect(host.onStop).toBeNull();
  chat.attach();
  expect(host.onStop).not.toBeNull();
});
