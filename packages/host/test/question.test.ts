// The agent asks the user something mid-turn (OpenCode's question tool): the turn waits, the phone
// gets the question, and its answer (tapped or typed) goes back to the agent. Scripted agent, no LLM.
import type { Question, QuestionValue } from '@shapeshift/protocol';
import { afterAll, beforeAll, expect, it } from 'vitest';
import type { AgentBackend, AgentEvent } from '../src/agent/backend.ts';
import { answerText, createChat } from '../src/chat.ts';
import { createHost, type Host } from '../src/host.ts';
import { makeWorkspace, removeWorkspaces, startPhone, waitFor } from './helpers.ts';

const colour: Question = {
  id: 'frm_colour',
  title: 'Questions',
  fields: [
    {
      key: 'q0',
      type: 'string',
      title: 'Colour',
      description: 'Which colour?',
      options: [
        { value: 'red', label: 'Red' },
        { value: 'blue', label: 'Blue' },
      ],
      custom: true,
    },
  ],
};
const two: Question = {
  id: 'frm_two',
  title: 'Questions',
  fields: [
    { key: 'a', type: 'string', title: 'Colour' },
    { key: 'b', type: 'boolean', title: 'Dark mode' },
  ],
};

const screen = (title: string) => `import { Text } from 'react-native'
function Home() { return <Text>${title}</Text> }
export default { name: 'home', inject: ['ui'], apply(ctx: any) { ctx.ui.screen('home', Home) } }`;

// Each prompt: optionally ask a question and wait for it, then optionally write the home screen.
type Step = { ask?: Question; write?: (answer: string) => string };
const ws = makeWorkspace();
const steps: Step[] = [
  { write: () => screen('v1') }, // turn 1: a change, no question
  { ask: colour, write: (a) => screen(a) }, // turn 2: asks, then uses the answer
  { ask: colour }, // turn 3: asks, answered by typing; changes nothing
  { ask: two }, // turn 4: two fields, the user types something else: question dropped
];
const answers: { id: string; answer: Record<string, QuestionValue> }[] = [];
const dismissed: { id: string; message?: string | undefined }[] = [];
let settle: ((answer: string) => void) | null = null;
let n = 0;

const backend: AgentBackend = {
  name: 'fake',
  files: { instructions: 'AGENTS.md', skills: '.claude/skills' },
  async createSession() {
    return { id: 'ses_q' };
  },
  async *prompt(): AsyncIterable<AgentEvent> {
    const step = steps[n++]!;
    let answer = '';
    if (step.ask) {
      const got = new Promise<string>((r) => (settle = r));
      yield { type: 'question', question: step.ask };
      answer = await got;
    }
    if (step.write) ws.write('home', step.write(answer));
    yield { type: 'text', delta: 'ok' };
    yield { type: 'turn-end', outcome: 'succeeded', lastMessageId: 'm' + n };
  },
  async answer(_sid, id, answer) {
    answers.push({ id, answer });
    settle?.(String(Object.values(answer)[0]));
  },
  async dismiss(_sid, id, message) {
    dismissed.push({ id, message });
    settle?.('');
  },
  async fork() {
    return { id: 'ses_q2' };
  },
  async interrupt() {},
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

it('a turn that changes the plugins says so', async () => {
  const r = await chat.send('make v1');
  expect(r).toMatchObject({ changed: true });
});

it('the phone gets the question, the turn waits, and a tapped answer carries it on', async () => {
  const turn = chat.send('change the colour');
  expect(await waitFor(() => events('question').length === 1)).toBe(true);
  expect(events('question')[0]).toMatchObject({ id: 'frm_colour', fields: colour.fields });
  expect(events('status').at(-1)).toMatchObject({ phase: 'waiting' });
  expect(host.busy).toBe(true); // still the same turn

  phone.client.answer('frm_colour', { q0: 'blue' });
  const r = await turn;
  expect(answers).toEqual([{ id: 'frm_colour', answer: { q0: 'blue' } }]);
  expect(events('answered')[0]).toMatchObject({ id: 'frm_colour', text: 'Blue' });
  expect(r).toMatchObject({ outcome: 'succeeded', changed: true });
  expect(await waitFor(() => phone.text().includes('blue'))).toBe(true);
  // Kept in the conversation: the question and its answer, between the message and the result.
  const turn2 = chat.entries.filter((e) => 'turn' in e.entry && e.entry.turn === 2).map((e) => e.entry.type);
  expect(turn2).toEqual(['user', 'question', 'answered', 'reply', 'turn-end']);
  expect(chat.entries.find((e) => e.entry.type === 'answered')?.entry).toEqual({ type: 'answered', turn: 2, id: 'frm_colour', text: 'Blue' });
});

it('typing a message answers a one-field question; a turn that changes nothing says so', async () => {
  const turn = chat.send('ask me again');
  await waitFor(() => events('question').length === 2);
  phone.client.chat('green please');
  const r = await turn;
  expect(answers[1]).toEqual({ id: 'frm_colour', answer: { q0: 'green please' } });
  expect(events('answered')[1]).toMatchObject({ text: 'green please' });
  expect(r).toMatchObject({ changed: false });
  expect(await waitFor(() => events('turn-end').length === 3)).toBe(true);
  expect(events('turn-end').at(-1)).toMatchObject({ changed: false });
});

it('typing instead of filling in a longer question drops it and tells the agent what was said', async () => {
  const turn = chat.send('ask two things');
  await waitFor(() => events('question').length === 3);
  phone.client.chat('never mind, just make it nice');
  await turn;
  expect(dismissed).toEqual([{ id: 'frm_two', message: expect.stringContaining('never mind, just make it nice') }]);
  expect(events('answered')[2]).toMatchObject({ id: 'frm_two', cancelled: true, text: 'never mind, just make it nice' });
});

it('an answer to a question that is no longer open is refused', async () => {
  phone.client.answer('frm_colour', { q0: 'red' });
  expect(await waitFor(() => events('error').some((e) => /no longer open/.test(String(e.message))))).toBe(true);
  expect(answers).toHaveLength(2);
});

it('answers show as labels, Yes/No and lists', () => {
  expect(answerText(colour, { q0: 'red' })).toBe('Red');
  expect(answerText(two, { a: 'teal', b: true })).toBe('Colour: teal\nDark mode: Yes');
  expect(answerText({ ...colour, fields: [{ key: 'm', type: 'multiselect', options: colour.fields[0]!.options! }] }, { m: ['red', 'blue'] })).toBe(
    'Red, Blue',
  );
});
