// What a phone gets when it connects: a snapshot of the stored conversation (and of the turn running
// now), so its chat is the same after a host restart, a reconnect mid-turn or a workspace switch.
// Scripted agent, no LLM.
import type { Question } from '@shapeshift/protocol';
import { afterEach, expect, it } from 'vitest';
import type { AgentBackend, AgentEvent } from '../src/agent/backend.ts';
import { createChat } from '../src/chat.ts';
import { createHost, type Host } from '../src/host.ts';
import { makeWorkspace, removeWorkspaces, startPhone, waitFor } from './helpers.ts';

const screen = (title: string) => `import { Text } from 'react-native'
function Home() { return <Text>${title}</Text> }
export default { name: 'home', inject: ['ui'], apply(ctx: any) { ctx.ui.screen('home', Home) } }`;

const colour: Question = { id: 'frm_colour', title: 'Colour', fields: [{ key: 'q0', type: 'string' }] };

// Each prompt writes a screen and says something; `ask` waits for the answer, and `hang` then waits
// until the test calls finish().
function agent(ws: ReturnType<typeof makeWorkspace>, steps: { hang?: boolean; ask?: Question }[] = []) {
  let n = 0;
  let wake: (() => void) | null = null;
  let answered: (() => void) | null = null;
  const backend: AgentBackend = {
    name: 'fake',
    files: { instructions: 'AGENTS.md', skills: '.claude/skills' },
    async createSession() {
      return { id: 'ses_1' };
    },
    async *prompt(): AsyncIterable<AgentEvent> {
      const step = steps[n++] ?? {};
      ws.write('home', screen('v' + n));
      yield { type: 'text', delta: 'Writing ' };
      if (step.ask) {
        yield { type: 'question', question: step.ask };
        await new Promise<void>((r) => (answered = r)); // like a harness, the turn waits for the answer
      }
      if (step.hang) {
        yield { type: 'text', delta: 'version ' + n };
        await new Promise<void>((r) => (wake = r));
      }
      yield { type: 'turn-end', outcome: 'succeeded', lastMessageId: 'm' + n };
    },
    async fork(sid) {
      return { id: sid };
    },
    async interrupt() {},
    async answer() {
      answered?.();
    },
  };
  const finish = () => {
    wake?.();
    wake = null;
  };
  return { backend, finish, waiting: () => wake !== null };
}

const hosts: Host[] = [];
const phones: ReturnType<typeof startPhone>[] = [];
afterEach(async () => {
  for (const p of phones.splice(0)) p.stop();
  for (const h of hosts.splice(0)) await h.close();
  removeWorkspaces();
});

async function serve(ws: ReturnType<typeof makeWorkspace>, backend: AgentBackend) {
  const host = await createHost({ dir: ws.dir });
  hosts.push(host);
  const chat = createChat({ host, backend, deviceWaitMs: 0 });
  chat.attach();
  return { host, chat };
}

async function pair(host: Host, deviceId = 'phone-' + (phones.length + 1)) {
  const phone = startPhone({ deviceId, rn: { Text: 'Text' } });
  phones.push(phone);
  const p = host.pairing();
  phone.client.connect(p.url, p.token);
  await waitFor(() => phone.snapshots.length > 0);
  return phone;
}

it('after a host restart, a phone gets the whole conversation from disk', async () => {
  const ws = makeWorkspace();
  const a = agent(ws);
  const first = await serve(ws, a.backend);
  await first.chat.send('make v1');
  await first.chat.send('make v2');
  await first.host.close();

  const { host } = await serve(ws, a.backend); // the restart
  const phone = await pair(host);
  const s = phone.snapshots.at(-1)!;
  expect(s.live).toBeUndefined();
  expect(s.entries.map((e) => [e.seq, e.entry.type])).toEqual([
    [1, 'user'],
    [2, 'reply'],
    [3, 'turn-end'],
    [4, 'user'],
    [5, 'reply'],
    [6, 'turn-end'],
  ]);
  expect(s.entries[3]!.entry).toEqual({ type: 'user', turn: 2, text: 'make v2' });
  expect(s.entries[4]!.entry).toEqual({ type: 'reply', turn: 2, text: 'Writing ' });
  // Nothing is replayed as chat events.
  expect(phone.chat).toEqual([]);
});

it('a phone that connects mid-turn gets what the agent said so far, then the rest live', async () => {
  const ws = makeWorkspace();
  const a = agent(ws, [{ hang: true }]);
  const { host, chat } = await serve(ws, a.backend);
  const turn = chat.send('make v1');
  await waitFor(a.waiting);

  const phone = await pair(host);
  const s = phone.snapshots.at(-1)!;
  expect(s.entries.map((e) => e.entry.type)).toEqual(['user']);
  expect(s.live).toEqual({ turn: 1, phase: 'working', text: 'Writing version 1' });

  a.finish();
  await turn;
  await waitFor(() => phone.chat.some((e) => e.type === 'turn-end'));
  // After the turn the snapshot has no live part, and the reply is an entry.
  expect(chat.snapshot().live).toBeUndefined();
  expect(chat.snapshot().entries.map((e) => e.entry.type)).toEqual(['user', 'reply', 'turn-end']);
});

it('mid-turn after a question: the reply up to it is an entry, the question is open, the phase is waiting', async () => {
  const ws = makeWorkspace();
  const a = agent(ws, [{ ask: colour, hang: true }]);
  const { host, chat } = await serve(ws, a.backend);
  const turn = chat.send('make v1');
  await waitFor(() => chat.activity.kind === 'turn' && chat.activity.question !== null);

  const phone = await pair(host);
  const s = phone.snapshots.at(-1)!;
  expect(s.entries.map((e) => e.entry)).toEqual([
    { type: 'user', turn: 1, text: 'make v1' },
    { type: 'reply', turn: 1, text: 'Writing ' },
    { type: 'question', turn: 1, id: 'frm_colour', title: 'Colour', fields: colour.fields },
  ]);
  expect(s.live).toEqual({ turn: 1, phase: 'waiting', text: '' });

  await chat.answer('frm_colour', { q0: 'blue' });
  await waitFor(a.waiting);
  expect(chat.snapshot().live).toEqual({ turn: 1, phase: 'working', text: 'version 1' });
  a.finish();
  await turn;
});

it('a workspace switch sends the connected phones the new workspace’s conversation', async () => {
  const one = makeWorkspace();
  const two = makeWorkspace();
  const a = agent(one);
  const { host, chat } = await serve(one, a.backend);
  await chat.send('make v1');
  const phone = await pair(host);
  expect(phone.snapshots.at(-1)!.entries).toHaveLength(3);

  // As the CLI does it: detach the old chat, switch, start a chat in the new workspace.
  chat.detach();
  expect(host.chatSnapshot).toBeNull();
  await host.switchWorkspace({ dir: two.dir, workspace: 'two' });
  const before = phone.snapshots.length;
  createChat({ host, backend: agent(two).backend, deviceWaitMs: 0 }).attach();
  await waitFor(() => phone.snapshots.length > before);
  expect(phone.snapshots.at(-1)!.entries).toEqual([]);
});
