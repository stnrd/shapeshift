// The host's chat events turned into the Studio's chat, progress, toast and sheet.
import type { ChatEntry, ChatSnapshot } from '@shapeshift/runtime';
import { handleHostEvent, handleSnapshot } from '../../../packages/host/studio-seed/plugins/@studio/events';
import { getState, update, type Item } from '../../../packages/host/studio-seed/plugins/@studio/store';

jest.useFakeTimers();

const field = { key: 'q0', type: 'string', description: 'Which colour?', options: [], custom: true };
const kinds = () => getState().items.map((i) => (i.kind === 'question' ? `question:${i.state}` : i.kind));
const last = () => getState().items.at(-1) as Item & Record<string, unknown>;
const questionStates = () => getState().items.flatMap((i) => (i.kind === 'question' ? [`${i.questionId}:${i.state}`] : []));

const snapshot = (entries: ChatEntry[], live?: ChatSnapshot['live']): ChatSnapshot => ({
  t: 'chat-snapshot',
  entries: entries.map((entry, i) => ({ seq: i + 1, at: 1000 + i, entry })),
  ...(live && { live }),
});
const turnEnd = (turn: number, o: { commit?: string; changed?: boolean; title?: string; outcome?: 'succeeded' | 'failed' | 'interrupted'; stopped?: boolean } = {}): ChatEntry => ({
  type: 'turn-end',
  turn,
  outcome: o.outcome ?? 'succeeded',
  changed: o.changed ?? false,
  commit: o.commit ?? 'c0',
  summary: { title: o.title ?? '', details: [] },
  errors: {},
  held: [],
  fixes: 0,
  ms: 1,
  ...(o.stopped && { stopped: true }),
});

beforeEach(() => {
  update({ items: [], progress: null, checkpoints: [], currentId: null, undoId: null, suggestions: [], toast: null, sheet: { open: true, tab: 'checkpoints' } });
});

describe('replies', () => {
  it('joins the deltas of a turn into one reply, also when it is the first item', () => {
    handleHostEvent({ type: 'text', turn: 1, delta: 'Hello ' });
    handleHostEvent({ type: 'text', turn: 1, delta: 'world.' });
    expect(getState().items).toMatchObject([{ kind: 'reply', text: 'Hello world.' }]);
  });

  it('starts a new reply for a new turn', () => {
    handleHostEvent({ type: 'text', turn: 1, delta: 'One.' });
    handleHostEvent({ type: 'text', turn: 2, delta: 'Two.' });
    expect(getState().items.map((i) => i.kind === 'reply' && i.text)).toEqual(['One.', 'Two.']);
  });

  it('carries on below a cancelled question, and below an answer to a question the phone never saw', () => {
    handleHostEvent({ type: 'text', turn: 1, delta: 'Let me ask.' });
    handleHostEvent({ type: 'question', turn: 1, id: 'q1', title: 'Questions', fields: [field] });
    handleHostEvent({ type: 'answered', turn: 1, id: 'q1', cancelled: true });
    handleHostEvent({ type: 'text', turn: 1, delta: 'Then I pick.' });
    expect(kinds()).toEqual(['reply', 'question:closed', 'reply']);

    handleHostEvent({ type: 'answered', turn: 1, id: 'gone', text: 'Blue' });
    handleHostEvent({ type: 'text', turn: 1, delta: 'Blue it is.' });
    expect(kinds()).toEqual(['reply', 'question:closed', 'reply', 'user', 'reply']);
  });
});

describe('clearing the chat', () => {
  it('empties the chat, progress and suggestions; the snapshot after it starts empty too', () => {
    handleSnapshot(snapshot([{ type: 'user', turn: 1, text: 'hi' }, { type: 'reply', turn: 1, text: 'hello' }, turnEnd(1)]));
    update({ suggestions: ['more'] });
    handleHostEvent({ type: 'status', phase: 'cleared' });
    expect(getState().items).toEqual([]);
    expect(getState().progress).toBeNull();
    expect(getState().suggestions).toEqual([]);
    handleSnapshot(snapshot([{ type: 'cleared' }, { type: 'user', turn: 2, text: 'again' }]));
    expect(kinds()).toEqual(['user']);
  });
});

describe('questions', () => {
  it('an answer closes only its own question', () => {
    handleHostEvent({ type: 'question', turn: 1, id: 'q1', title: 'Questions', fields: [field] });
    handleHostEvent({ type: 'question', turn: 1, id: 'q2', title: 'Questions', fields: [field] });
    handleHostEvent({ type: 'answered', turn: 1, id: 'q2', text: 'Red' });
    expect(questionStates()).toEqual(['q1:open', 'q2:closed']);
  });

  it('a question shows a toast with what it asks only while the sheet is closed', () => {
    handleHostEvent({ type: 'question', turn: 1, id: 'q1', title: 'Questions', fields: [field] });
    expect(getState().toast).toBeNull();
    update({ sheet: { open: false, tab: 'chat' } });
    handleHostEvent({ type: 'question', turn: 1, id: 'q2', title: 'Questions', fields: [field] });
    expect(getState().toast).toMatchObject({ title: 'A question for you', detail: 'Which colour?', undo: false });
  });

  it('shows no toast for a question in the snapshot, but does for the next one', () => {
    update({ sheet: { open: false, tab: 'chat' } });
    handleSnapshot(snapshot([{ type: 'user', turn: 1, text: 'hi' }, { type: 'question', turn: 1, id: 'q1', title: 'Questions', fields: [field] }], { turn: 1, phase: 'waiting', text: '' }));
    expect(getState().toast).toBeNull();
    handleHostEvent({ type: 'question', turn: 1, id: 'q2', title: 'Questions', fields: [field] });
    expect(getState().toast).toMatchObject({ title: 'A question for you' });
  });

  it('a cancelled answer adds no message', () => {
    handleHostEvent({ type: 'question', turn: 1, id: 'q1', title: 'Questions', fields: [field] });
    handleHostEvent({ type: 'answered', turn: 1, id: 'q1', cancelled: true });
    expect(kinds()).toEqual(['question:closed']);
  });

  it('back from a question asked while fixing, it is still fixing', () => {
    handleHostEvent({ type: 'user', turn: 1, text: 'fix it' });
    handleHostEvent({ type: 'status', turn: 1, phase: 'fixing' });
    handleHostEvent({ type: 'status', turn: 1, phase: 'waiting' });
    handleHostEvent({ type: 'status', turn: 1, phase: 'waiting' }); // a second question
    handleHostEvent({ type: 'status', turn: 1, phase: 'working' });
    expect(getState().progress?.step).toBe('fixing');
  });
});

describe('progress', () => {
  it('keeps when the turn started', () => {
    handleHostEvent({ type: 'user', turn: 1, text: 'go' });
    const startedAt = getState().progress?.startedAt;
    jest.advanceTimersByTime(5000);
    handleHostEvent({ type: 'status', turn: 1, phase: 'checking' });
    expect(getState().progress?.startedAt).toBe(startedAt);
  });

  it('counts a patch as writing, and finds the plugin in an absolute path', () => {
    handleHostEvent({ type: 'user', turn: 1, text: 'go' });
    handleHostEvent({ type: 'tool', turn: 1, name: 'apply_patch', path: '/Users/me/app/plugins/home/index.tsx' });
    expect(getState().progress).toMatchObject({ step: 'writing', plugins: ['home'] });
  });

  it('an undo stays an undo while the agent writes files', () => {
    update({ progress: { turn: null, step: 'undoing', startedAt: 0 } });
    handleHostEvent({ type: 'tool', name: 'write', path: 'plugins/home/index.tsx' });
    expect(getState().progress).toEqual({ turn: null, step: 'undoing', startedAt: 0 });
  });

  it('stopping stays stopping while the agent winds down', () => {
    handleHostEvent({ type: 'user', turn: 1, text: 'add a list' });
    handleHostEvent({ type: 'status', turn: 1, phase: 'stopping' });
    handleHostEvent({ type: 'tool', turn: 1, name: 'write', path: 'plugins/list/index.tsx' });
    handleHostEvent({ type: 'status', turn: 1, phase: 'checking' });
    expect(getState().progress).toMatchObject({ step: 'stopping' });
  });

  it('a reset ends the progress, closes questions and says so', () => {
    handleHostEvent({ type: 'user', turn: 1, text: '/reset' });
    handleHostEvent({ type: 'question', turn: 1, id: 'q1', title: 'Questions', fields: [field] });
    handleHostEvent({ type: 'status', phase: 'reset' });
    expect(getState().progress).toBeNull();
    expect(kinds()).toEqual(['user', 'question:closed', 'notice']);
    expect(last()).toMatchObject({ tone: 'info', text: 'Started from scratch: all plugins are removed. Undo brings them back.' });
  });

  it('a switch to another project on the computer ends the progress and names the app', () => {
    handleHostEvent({ type: 'user', turn: 1, text: 'go' });
    handleHostEvent({ type: 'status', phase: 'project', text: 'Snake' });
    expect(getState().progress).toBeNull();
    expect(last()).toMatchObject({ kind: 'notice', tone: 'info', text: 'Switched to the project “Snake”.' });
    expect(getState().toast).toMatchObject({ title: 'Switched to “Snake”' });
  });
});

describe('errors', () => {
  it('an error while waiting on a question keeps waiting; otherwise it ends the progress', () => {
    handleHostEvent({ type: 'user', turn: 1, text: 'go' });
    handleHostEvent({ type: 'status', turn: 1, phase: 'waiting' });
    handleHostEvent({ type: 'error', message: 'That question is already answered.' });
    expect(getState().progress?.step).toBe('waiting');
    expect(last()).toMatchObject({ kind: 'notice', tone: 'error', text: 'That question is already answered.' });
    handleHostEvent({ type: 'status', turn: 1, phase: 'working' });
    handleHostEvent({ type: 'error', message: 'boom' });
    expect(getState().progress).toBeNull();
  });
});

describe('rolling back', () => {
  it('ends the progress, closes questions and shows a toast', () => {
    update({ sheet: { open: false, tab: 'chat' }, progress: { turn: null, step: 'undoing', startedAt: 0 } });
    handleHostEvent({ type: 'question', turn: 1, id: 'q1', title: 'Questions', fields: [field] });
    handleHostEvent({ type: 'rolled-back', to: 'abc' });
    expect(getState().progress).toBeNull();
    expect(kinds()).toEqual(['question:closed', 'notice']);
    expect(getState().toast).toMatchObject({ title: 'Went back to the previous version', detail: 'Your data is kept' });
  });
});

describe('the end of a turn', () => {
  it('a change closes the sheet and shows a toast that can undo it', () => {
    handleHostEvent({ type: 'user', turn: 1, text: 'add a list' });
    handleHostEvent({ type: 'turn-end', turn: 1, commit: 'c1', changed: true, summary: { title: 'Added a list', details: ['Tap to add'] }, suggestions: ['Sort it'] });
    expect(last()).toMatchObject({ kind: 'change', title: 'Added a list' });
    expect(getState().sheet).toEqual({ open: false, tab: 'checkpoints' });
    expect(getState().toast).toMatchObject({ title: 'Added a list', detail: 'Tap to add', undo: true });
    expect(getState().suggestions).toEqual(['Sort it']);
    handleHostEvent({ type: 'user', turn: 2, text: 'sort it' });
    expect(getState().suggestions).toEqual([]);
  });

  it('a toast goes away by itself, an error toast stays', () => {
    handleHostEvent({ type: 'turn-end', turn: 1, commit: 'c1', changed: true, summary: { title: 'Added a list', details: [] } });
    expect(getState().toast).not.toHaveProperty('detail');
    jest.advanceTimersByTime(6000);
    expect(getState().toast).toBeNull();
    // the same timer is used by every toast: an error toast must not be hidden by it
    const { showToast } = require('../../../packages/host/studio-seed/plugins/@studio/store');
    showToast({ title: 'No connection', undo: false, tone: 'error' });
    jest.advanceTimersByTime(60_000);
    expect(getState().toast).toMatchObject({ title: 'No connection' });
  });

  it('a change in the snapshot leaves the sheet and toast alone', () => {
    handleSnapshot(snapshot([{ type: 'user', turn: 1, text: 'add a list' }, turnEnd(1, { commit: 'c1', changed: true, title: 'Added a list' })]));
    expect(kinds()).toEqual(['user', 'change']);
    expect(getState().sheet.open).toBe(true);
    expect(getState().toast).toBeNull();
  });

  it('a turn without an outcome that made a commit is a change', () => {
    handleHostEvent({ type: 'turn-end', turn: 1, commit: 'c1', summary: { title: 'Added a list', details: [] } });
    expect(kinds()).toEqual(['change']);
  });

  it('a failed turn offers to retry the last message', () => {
    handleHostEvent({ type: 'user', turn: 1, text: 'add a list' });
    handleHostEvent({ type: 'turn-end', turn: 1, outcome: 'failed', error: 'model down' });
    expect(last()).toMatchObject({ kind: 'notice', tone: 'error', retry: 'add a list' });
  });

  it('an empty balance is said as such', () => {
    handleHostEvent({ type: 'user', turn: 1, text: 'add a list' });
    handleHostEvent({ type: 'turn-end', turn: 1, outcome: 'failed', error: 'You’re out of Vibe allowance.', errorCode: 'balance' });
    expect(last()).toMatchObject({ kind: 'notice', tone: 'error', text: expect.stringContaining('balance is empty'), retry: 'add a list' });
  });

  it('a change with errors is kept back, and offers to retry', () => {
    handleHostEvent({ type: 'user', turn: 1, text: 'add a list' });
    handleHostEvent({ type: 'text', turn: 1, delta: 'Added a list.' });
    handleHostEvent({ type: 'turn-end', turn: 1, outcome: 'succeeded', commit: 'c1', changed: true, errors: { list: ['TypeError'] } });
    expect(kinds()).toEqual(['user', 'notice']);
    expect(last()).toMatchObject({ tone: 'kept', retry: 'add a list' });
  });

  it('a stopped turn keeps what the agent said, and says the app is unchanged', () => {
    handleHostEvent({ type: 'user', turn: 1, text: 'add a list' });
    handleHostEvent({ type: 'text', turn: 1, delta: 'Let me look.' });
    handleHostEvent({ type: 'turn-end', turn: 1, outcome: 'interrupted', stopped: true, commit: 'c1', changed: false });
    expect(kinds()).toEqual(['user', 'reply', 'notice']);
    expect(last()).toMatchObject({ tone: 'info', text: 'Stopped. Your app is unchanged.' });
    expect(getState().progress).toBeNull();
    expect(getState().toast).toBeNull();
  });

  it('a stopped turn that changed the app says so, with a toast that can undo it', () => {
    handleHostEvent({ type: 'user', turn: 1, text: 'add a list' });
    handleHostEvent({ type: 'turn-end', turn: 1, outcome: 'interrupted', stopped: true, commit: 'c1', changed: true });
    expect(last()).toMatchObject({ tone: 'info', text: 'Stopped. What I changed so far is kept; undo takes it back.' });
    expect(getState().toast).toMatchObject({ title: 'Stopped', undo: true });
  });

  it('a stopped turn whose code was held back left the app unchanged', () => {
    handleHostEvent({ type: 'turn-end', turn: 1, outcome: 'interrupted', stopped: true, commit: 'c1', changed: true, errors: { list: ['TypeError'] } });
    expect(last()).toMatchObject({ text: 'Stopped. Your app is unchanged.' });
  });

  it('a turn with no reply and no change adds nothing', () => {
    handleHostEvent({ type: 'user', turn: 1, text: 'hm' });
    handleHostEvent({ type: 'turn-end', turn: 1, outcome: 'succeeded', changed: false });
    expect(kinds()).toEqual(['user']);
  });
});

describe('snapshot', () => {
  it('builds the chat from the stored conversation, with the times it happened', () => {
    handleSnapshot(
      snapshot([
        { type: 'user', turn: 1, text: 'what can you do?' },
        { type: 'reply', turn: 1, text: 'Lots.' },
        turnEnd(1),
        { type: 'user', turn: 2, text: 'add a list' },
        turnEnd(2, { commit: 'c2', changed: true, title: 'Added a list' }),
        { type: 'rolled-back', commit: 'c3', to: 'c0', current: 'root', title: 'x' },
        { type: 'reset' },
      ]),
    );
    expect(kinds()).toEqual(['user', 'reply', 'user', 'change', 'notice', 'notice']);
    expect(getState().items.map((i) => i.at)).toEqual([1000, 1002, 1003, 1004, 1005, 1006]); // a reply moves below its turn's end, as live
    expect(getState().items[1]).toMatchObject({ kind: 'reply', text: 'Lots.' });
    expect(getState().progress).toBeNull();
    expect(getState().toast).toBeNull();
  });

  it('replaces what the chat showed', () => {
    handleHostEvent({ type: 'user', turn: 7, text: 'old' });
    handleSnapshot(snapshot([{ type: 'user', turn: 1, text: 'new' }, turnEnd(1)]));
    expect(getState().items).toMatchObject([{ kind: 'user', text: 'new' }]);
  });

  it('without a running turn: no progress, and an open question is closed', () => {
    update({ progress: { turn: 1, step: 'writing', startedAt: 0 } });
    handleSnapshot(snapshot([{ type: 'user', turn: 1, text: 'hi' }, { type: 'question', turn: 1, id: 'q1', title: 'Questions', fields: [field] }]));
    expect(getState().progress).toBeNull();
    expect(questionStates()).toEqual(['q1:closed']);
  });

  it('mid-turn: shows what the agent said so far and carries on with the live events', () => {
    handleSnapshot(snapshot([{ type: 'user', turn: 1, text: 'add a list' }], { turn: 1, phase: 'working', text: 'Sure, ' }));
    expect(getState().progress).toMatchObject({ turn: 1, step: 'thinking' });
    handleHostEvent({ type: 'text', turn: 1, delta: 'adding it.' });
    expect(getState().items).toMatchObject([{ kind: 'user' }, { kind: 'reply', text: 'Sure, adding it.' }]);
  });

  it('mid-turn while waiting for an answer: the question stays open', () => {
    handleSnapshot(
      snapshot(
        [
          { type: 'user', turn: 1, text: 'add a list' },
          { type: 'reply', turn: 1, text: 'One thing first.' },
          { type: 'question', turn: 1, id: 'q1', title: 'Questions', fields: [field] },
        ],
        { turn: 1, phase: 'waiting', text: '' },
      ),
    );
    expect(kinds()).toEqual(['user', 'reply', 'question:open']);
    expect(getState().progress).toMatchObject({ step: 'waiting' });
  });

  it('after a project switch, keeps the switch notice below the new chat', () => {
    handleHostEvent({ type: 'user', turn: 1, text: 'in the old app' });
    handleHostEvent({ type: 'status', phase: 'project', text: 'Groceries' });
    handleSnapshot(snapshot([{ type: 'user', turn: 1, text: 'in the new app' }, turnEnd(1)]));
    expect(getState().items).toMatchObject([{ kind: 'user', text: 'in the new app' }, { kind: 'notice', tone: 'info' }]);
    // only once: a later snapshot (a reconnect) doesn't bring it back
    handleSnapshot(snapshot([{ type: 'user', turn: 1, text: 'in the new app' }, turnEnd(1)]));
    expect(kinds()).toEqual(['user']);
  });
});
