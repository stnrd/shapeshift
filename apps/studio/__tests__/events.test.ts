// The host's chat events turned into the Studio's chat, progress, toast and sheet.
import { handleHostEvent } from '../src/state/events';
import { getState, update } from '../src/state/store';

jest.useFakeTimers();

beforeEach(() => {
  update({ items: [], progress: null, checkpoints: [], currentId: null, undoId: null, suggestions: [], toast: null, sheet: { open: true, tab: 'checkpoints' } });
});

describe('questions', () => {
  it('back from a question asked while fixing, it is still fixing', () => {
    handleHostEvent({ type: 'user', turn: 1, text: 'fix it' });
    handleHostEvent({ type: 'status', turn: 1, phase: 'fixing' });
    handleHostEvent({ type: 'status', turn: 1, phase: 'waiting' });
    handleHostEvent({ type: 'status', turn: 1, phase: 'waiting' }); // a second question
    handleHostEvent({ type: 'status', turn: 1, phase: 'working' });
    expect(getState().progress?.step).toBe('fixing');
  });
});
