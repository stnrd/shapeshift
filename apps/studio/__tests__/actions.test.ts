// What the UI can do, with a fake connection to the host.
import { answerQuestion, closeSheet, goTo, isCommand, sendMessage, stop, undo } from '../src/state/actions';
import { getState, update, type Item } from '../src/state/store';

const mockClient = { chat: jest.fn(), answer: jest.fn(), undo: jest.fn(), reset: jest.fn(), stop: jest.fn() };
let mockOnline = true;
jest.mock('../src/state/connection', () => ({ getClient: () => (mockOnline ? mockClient : null), unpairPhone: jest.fn() }));

const question = (questionId: string, state: 'open' | 'sent' | 'closed'): Item => ({ kind: 'question', id: questionId, questionId, turn: 1, title: 'Questions', fields: [], state, at: 0 });

beforeEach(() => {
  mockOnline = true;
  jest.clearAllMocks();
  update({ items: [], progress: null, undoId: 'aaa', link: 'connected', toast: null, sheet: { open: true, tab: 'checkpoints' } });
});

it('sends a message only while connected', () => {
  expect(sendMessage('make it blue')).toBe(true);
  expect(mockClient.chat).toHaveBeenCalledWith('make it blue');
  update({ link: 'reconnecting' as never });
  expect(sendMessage('make it red')).toBe(false);
  expect(mockClient.chat).toHaveBeenCalledTimes(1);
  expect(getState().items.at(-1)).toMatchObject({ kind: 'notice', tone: 'error' });
});

it('knows the hidden commands, whatever their case and spacing', () => {
  expect(isCommand(' /RESET ')).toBe(true);
  expect(isCommand('/unpair')).toBe(true);
  expect(isCommand('reset')).toBe(false);
});

it('marks only the open question as sent', () => {
  update({ items: [question('q1', 'closed'), question('q2', 'open')] });
  expect(answerQuestion('q1', {})).toBe(true);
  expect(answerQuestion('q2', { q0: 'red' })).toBe(true);
  expect(getState().items.map((i) => i.kind === 'question' && i.state)).toEqual(['closed', 'sent']);
});

it('undoes only when idle, and goes only to the undo target', () => {
  update({ progress: { turn: 1, step: 'thinking', startedAt: 0 } });
  undo();
  goTo('aaa');
  expect(mockClient.undo).not.toHaveBeenCalled();

  update({ progress: null });
  goTo('bbb');
  expect(mockClient.undo).not.toHaveBeenCalled();
  goTo('aaa');
  expect(mockClient.undo).toHaveBeenCalledTimes(1);
  expect(getState().progress).toMatchObject({ step: 'undoing' });
});

it('stops only a running turn, and only once', () => {
  stop();
  update({ progress: { turn: 1, step: 'undoing', startedAt: 0 } });
  stop();
  expect(mockClient.stop).not.toHaveBeenCalled();

  update({ progress: { turn: 1, step: 'writing', startedAt: 5, plugins: ['home'] } });
  stop();
  stop();
  expect(mockClient.stop).toHaveBeenCalledTimes(1);
  expect(getState().progress).toEqual({ turn: 1, step: 'stopping', startedAt: 5, plugins: ['home'] });
});

it('closing the sheet keeps its tab', () => {
  closeSheet();
  expect(getState().sheet).toEqual({ open: false, tab: 'checkpoints' });
});
