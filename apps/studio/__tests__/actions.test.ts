// What the UI can do, with a fake connection to the host.
import { launchCamera, launchImageLibrary } from 'react-native-image-picker';
import { answerQuestion, attachImages, closeSheet, goTo, isCommand, removeAttachment, sendMessage, stop, undo } from '../src/state/actions';
import { handleHostEvent } from '../src/state/events';
import { getState, update, type Item } from '../src/state/store';

const mockClient = { chat: jest.fn(), answer: jest.fn(), undo: jest.fn(), reset: jest.fn(), stop: jest.fn() };
let mockOnline = true;
jest.mock('../src/state/connection', () => ({ getClient: () => (mockOnline ? mockClient : null), unpairPhone: jest.fn() }));

const question = (questionId: string, state: 'open' | 'sent' | 'closed'): Item => ({ kind: 'question', id: questionId, questionId, turn: 1, title: 'Questions', fields: [], state, at: 0 });

beforeEach(() => {
  mockOnline = true;
  jest.clearAllMocks();
  update({ items: [], progress: null, undoId: 'aaa', link: 'connected', toast: null, attachments: [], sheet: { open: true, tab: 'checkpoints' } });
});

const asset = (n: number) => ({ uri: `file:///p${n}.jpg`, base64: `AAA${n}`, type: 'image/jpeg', width: 1200, height: 800 });

it('sends picked images with the message and shows them when the host echoes their ids', async () => {
  (launchImageLibrary as jest.Mock).mockResolvedValueOnce({ assets: [asset(1), asset(2)] });
  await attachImages('library');
  expect(launchImageLibrary).toHaveBeenCalledWith(expect.objectContaining({ mediaType: 'photo', maxWidth: 1568, includeBase64: true, selectionLimit: 4 }));
  const [a, b] = getState().attachments;
  removeAttachment(b!.id);
  expect(getState().attachments).toHaveLength(1);

  expect(sendMessage('like this')).toBe(true);
  expect(mockClient.chat).toHaveBeenCalledWith('like this', [{ id: a!.id, mime: 'image/jpeg', data: 'AAA1' }]);
  expect(getState().attachments).toEqual([]);

  handleHostEvent({ type: 'user', turn: 1, text: 'like this', images: [{ id: a!.id }, { id: 'from-another-phone' }] });
  expect(getState().items.at(-1)).toMatchObject({
    kind: 'user',
    text: 'like this',
    images: [{ id: a!.id, uri: 'file:///p1.jpg', width: 1200, height: 800 }, { id: 'from-another-phone' }],
  });
});

it('shows the images when the host echoes the message before the chat call returns', async () => {
  // The demo host answers synchronously, so its echo arrives inside client.chat().
  (launchImageLibrary as jest.Mock).mockResolvedValueOnce({ assets: [asset(1)] });
  await attachImages('library');
  const [a] = getState().attachments;
  mockClient.chat.mockImplementationOnce((text: string) => handleHostEvent({ type: 'user', turn: 1, text, images: [{ id: a!.id }] }));

  sendMessage('echoed at once');
  expect(getState().items.at(-1)).toMatchObject({
    kind: 'user',
    text: 'echoed at once',
    images: [{ id: a!.id, uri: 'file:///p1.jpg', width: 1200, height: 800 }],
  });
});

it('picks no more than 4 images per message', async () => {
  (launchImageLibrary as jest.Mock).mockResolvedValueOnce({ assets: [asset(1), asset(2), asset(3)] });
  await attachImages('library');
  (launchImageLibrary as jest.Mock).mockResolvedValueOnce({ assets: [asset(4), asset(5)] });
  await attachImages('library');
  expect(launchImageLibrary).toHaveBeenLastCalledWith(expect.objectContaining({ selectionLimit: 1 }));
  expect(getState().attachments).toHaveLength(4);
  await attachImages('library');
  expect(launchImageLibrary).toHaveBeenCalledTimes(2);
  expect(getState().items.at(-1)).toMatchObject({ kind: 'notice', text: 'You can add up to 4 images to a message.' });
});

it('says so when there is no camera, and keeps a command from taking the images', async () => {
  (launchCamera as jest.Mock).mockResolvedValueOnce({ errorCode: 'camera_unavailable' });
  await attachImages('camera');
  expect(getState().items.at(-1)).toMatchObject({ kind: 'notice', text: 'This phone has no camera to take a photo with.' });
  (launchImageLibrary as jest.Mock).mockResolvedValueOnce({ assets: [asset(1)] });
  await attachImages('library');
  sendMessage('/reset');
  expect(getState().attachments).toHaveLength(1);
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
