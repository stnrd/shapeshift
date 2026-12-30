// The Checkpoints tab shows the host's list (built from git); the phone keeps no list of its own.
import { canGoTo } from '../../../packages/host/studio-seed/plugins/@studio/actions';
import { handleHistory, handleHostEvent } from '../../../packages/host/studio-seed/plugins/@studio/events';
import { getState, update, ROOT_ID } from '../../../packages/host/studio-seed/plugins/@studio/store';

jest.useFakeTimers(); // toasts hide themselves after a few seconds
jest.mock('../../../packages/host/studio-seed/plugins/@studio/link', () => ({ getHost: () => null, bindHost: () => {} }));

const a = { id: 'aaa', title: 'Added a home screen', at: 1 };
const b = { id: 'bbb', title: 'Made it blue', at: 2 };

beforeEach(() => {
  update({ items: [], progress: null, checkpoints: [], currentId: null, undoId: null, link: 'connected', sheet: { open: true, tab: 'chat' } });
});

it('takes the list, the current checkpoint and the undo target from the host', () => {
  handleHistory({ t: 'history', checkpoints: [a, b], current: 'bbb', undo: 'aaa' });
  expect(getState()).toMatchObject({ checkpoints: [a, b], currentId: 'bbb', undoId: 'aaa' });
  expect(canGoTo('aaa')).toBe(true);
  expect(canGoTo(ROOT_ID)).toBe(false);
});

it('a finished change shows a change card but leaves the list to the host', () => {
  handleHostEvent({ type: 'user', turn: 1, text: 'make it blue' });
  handleHostEvent({ type: 'turn-end', turn: 1, outcome: 'succeeded', commit: 'bbb', changed: true, summary: { title: 'Made it blue', details: [] } });
  expect(getState().items.at(-1)).toMatchObject({ kind: 'change', checkpointId: 'bbb', title: 'Made it blue' });
  expect(getState().checkpoints).toEqual([]);
});

it('after an undo the host says where the app is, even for a checkpoint the phone never saw made', () => {
  handleHistory({ t: 'history', checkpoints: [a, b], current: 'aaa', undo: 'bbb' });
  handleHostEvent({ type: 'rolled-back', to: 'aaa-some-commit', current: 'aaa', title: 'Added a home screen' });
  expect(getState().currentId).toBe('aaa');
  expect(getState().items.at(-1)).toMatchObject({ kind: 'notice', text: 'Went back to “Added a home screen”. Your data is kept.' });
  handleHostEvent({ type: 'rolled-back', to: 'init', current: ROOT_ID });
  expect(getState().items.at(-1)).toMatchObject({ text: 'Went back to an empty app. Your data is kept.' });
});
