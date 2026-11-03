import { closeQuestions, handleHostEvent } from '../src/state/events';
import { getState, update } from '../src/state/store';

jest.useFakeTimers(); // the change toast hides itself after a few seconds

const kinds = () => getState().items.map((i) => (i.kind === 'question' ? `question:${i.state}` : i.kind));
const field = { key: 'q0', type: 'string', description: 'Which colour?', options: [{ value: 'red', label: 'Red' }], custom: true };

beforeEach(() => {
  update({ items: [], progress: null, checkpoints: [], currentId: null, sheet: { open: true, tab: 'chat' } });
});

it('a question pauses the turn and its answer shows as your message; the reply carries on below', () => {
  handleHostEvent({ type: 'user', turn: 1, text: 'change the colour' });
  handleHostEvent({ type: 'text', turn: 1, delta: 'Sure.' });
  handleHostEvent({ type: 'question', turn: 1, id: 'frm_1', title: 'Questions', fields: [field] });
  handleHostEvent({ type: 'status', turn: 1, phase: 'waiting' });
  expect(getState().progress?.step).toBe('waiting');
  expect(kinds()).toEqual(['user', 'reply', 'question:open']);

  handleHostEvent({ type: 'answered', turn: 1, id: 'frm_1', text: 'Red' });
  handleHostEvent({ type: 'status', turn: 1, phase: 'working' });
  handleHostEvent({ type: 'text', turn: 1, delta: 'Made it red.' });
  expect(getState().progress?.step).toBe('changing');
  expect(kinds()).toEqual(['user', 'reply', 'question:closed', 'user', 'reply']);

  handleHostEvent({ type: 'turn-end', turn: 1, outcome: 'succeeded', commit: 'abc123', changed: true });
  expect(getState().progress).toBeNull();
  expect(kinds()).toEqual(['user', 'reply', 'question:closed', 'user', 'change']);
});

it('a turn that changed nothing keeps its reply instead of becoming a change', () => {
  handleHostEvent({ type: 'user', turn: 2, text: 'which colour is it?' });
  handleHostEvent({ type: 'text', turn: 2, delta: 'It is blue.' });
  handleHostEvent({ type: 'turn-end', turn: 2, outcome: 'succeeded', commit: 'def456', changed: false });
  expect(kinds()).toEqual(['user', 'reply']);
  expect(getState().checkpoints).toHaveLength(0);
});

it('an open question is closed when the turn ends without an answer', () => {
  handleHostEvent({ type: 'question', turn: 3, id: 'frm_3', title: 'Questions', fields: [field] });
  expect(closeQuestions().map((i) => i.kind === 'question' && i.state)).toEqual(['closed']);
  handleHostEvent({ type: 'turn-end', turn: 3, outcome: 'interrupted' });
  expect(kinds()).toEqual(['question:closed', 'notice']);
});
