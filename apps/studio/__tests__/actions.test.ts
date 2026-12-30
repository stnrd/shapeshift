// What the UI can do, with a fake connection to the host.
import { Alert } from 'react-native';
import { launchCamera, launchImageLibrary } from 'react-native-image-picker';
import { allowAi, answerQuestion, attachImages, needsAiConsent, closeSheet, commandSuggestions, goTo, isCommand, removeAttachment, sendMessage, stop, undo } from '../../../packages/host/studio-seed/plugins/@studio/actions';
import { handleHostEvent } from '../../../packages/host/studio-seed/plugins/@studio/events';
import { getState, showToast, update, type Item } from '../../../packages/host/studio-seed/plugins/@studio/store';

const mockClient = { chat: jest.fn(), answer: jest.fn(), undo: jest.fn(), rollback: jest.fn(), reset: jest.fn(), stop: jest.fn(), command: jest.fn(), unpair: jest.fn(), setConsent: jest.fn(), startDemo: jest.fn() };
let mockOnline = true;
jest.mock('../../../packages/host/studio-seed/plugins/@studio/link', () => ({ getHost: () => (mockOnline ? mockClient : null), bindHost: () => {} }));

const question = (questionId: string, state: 'open' | 'sent' | 'closed'): Item => ({ kind: 'question', id: questionId, questionId, turn: 1, title: 'Questions', fields: [], state, at: 0 });

beforeEach(() => {
  mockOnline = true;
  jest.clearAllMocks();
  update({ aiConsent: true, items: [], progress: null, undoId: 'aaa', link: 'connected', hostCommands: [], hostFeatures: [], currentId: null, toast: null, attachments: [], sheet: { open: true, tab: 'checkpoints' } });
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

it('knows the commands, whatever their case and spacing', () => {
  expect(isCommand(' /RESET ')).toBe(true);
  expect(isCommand('/unpair')).toBe(true);
  expect(isCommand('reset')).toBe(false);
  expect(isCommand('/reset everything')).toBe(false); // takes nothing: a message for the agent
  expect(isCommand('/project-list')).toBe(false); // not until the computer offers it
});

const hostCommands = ['project-list', 'project-open'];

it('lists the commands matching a "/" being typed, in the shared list’s order, with what they do', () => {
  const names = (text: string) => commandSuggestions(text).map((c) => c.name);
  expect(names('/')).toEqual(['reset', 'unpair']);
  update({ hostCommands: [...hostCommands, 'project-from-a-newer-host'] });
  expect(names('/')).toEqual(['reset', 'project-list', 'project-open', 'unpair']);
  expect(names('/RE')).toEqual(['reset']);
  expect(names('/pair')).toEqual(['unpair']); // contains; /pair itself is the terminal's
  expect(names('/project-open ')).toEqual(['project-open']); // the name is complete: what it takes
  expect(names('/zzz')).toEqual([]);
  expect(names('reset')).toEqual([]);
  expect(commandSuggestions('/project-o')[0]).toMatchObject({ args: '<number|name>', summary: expect.stringContaining('Switch') });
});

it('asks before /reset, and only then resets the computer', () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  sendMessage('/reset');
  expect(alert).toHaveBeenCalledWith('Start from scratch?', expect.any(String), expect.any(Array));
  expect(mockClient.reset).not.toHaveBeenCalled();
  alert.mock.calls[0]![2]!.find((b) => b.style === 'destructive')!.onPress!();
  expect(mockClient.reset).toHaveBeenCalled();
  expect(mockClient.chat).not.toHaveBeenCalled();
  alert.mockRestore();
});

it('runs the computer’s commands there, with what follows the name', () => {
  update({ hostCommands });
  expect(sendMessage('/Project-Open  Snake game ')).toBe(true);
  expect(sendMessage('/project-list')).toBe(true);
  expect(mockClient.command.mock.calls).toEqual([
    ['project-open', 'Snake game'],
    ['project-list', ''],
  ]);
  expect(mockClient.chat).not.toHaveBeenCalled();
  sendMessage('/project-delete 2'); // not a command: the agent gets it
  expect(mockClient.chat).toHaveBeenCalledWith('/project-delete 2');
});

it('says so when a computer command can’t run offline', () => {
  const alert = jest.spyOn(Alert, 'alert');
  update({ hostCommands, link: 'reconnecting' as never });
  expect(sendMessage('/project-list')).toBe(true);
  expect(sendMessage('/reset')).toBe(true);
  expect(alert).not.toHaveBeenCalled(); // not asked when it can't run anyway
  expect(mockClient.command).not.toHaveBeenCalled();
  expect(mockClient.reset).not.toHaveBeenCalled();
  alert.mockRestore();
  expect(getState().items.at(-2)).toMatchObject({ kind: 'notice', tone: 'error', text: 'Not connected to your computer, so /project-list didn’t run.' });
});

it('marks only the open question as sent', () => {
  update({ items: [question('q1', 'closed'), question('q2', 'open')] });
  expect(answerQuestion('q1', {})).toBe(true);
  expect(answerQuestion('q2', { q0: 'red' })).toBe(true);
  expect(getState().items.map((i) => i.kind === 'question' && i.state)).toEqual(['closed', 'sent']);
});

it('undoes only when idle, and goes only to the undo target of an older host', () => {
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

it('goes to any checkpoint but the current one of a host that can, when idle', () => {
  update({ hostFeatures: ['rollback'], currentId: 'ccc', progress: { turn: 1, step: 'thinking', startedAt: 0 } });
  goTo('bbb');
  update({ progress: null });
  goTo('ccc');
  expect(mockClient.rollback).not.toHaveBeenCalled();
  showToast({ title: 'Added a list', undo: true });
  goTo('bbb');
  expect(getState().toast).toBeNull(); // its Undo would now undo something else
  goTo('aaa'); // not while it goes to the first
  expect(mockClient.rollback.mock.calls).toEqual([['bbb']]);
  expect(mockClient.undo).not.toHaveBeenCalled();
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

it('sends no message to the agent until the user allows it, but runs commands', () => {
  update({ aiConsent: false, hostCommands: ['project-list'] });
  expect(needsAiConsent('make it blue')).toBe(true);
  expect(needsAiConsent('')).toBe(true); // images only
  expect(needsAiConsent('/project-list')).toBe(false);
  expect(sendMessage('make it blue')).toBe(false);
  expect(mockClient.chat).not.toHaveBeenCalled();
  expect(sendMessage('/project-list')).toBe(true);
  expect(mockClient.command).toHaveBeenCalledWith('project-list', '');

  allowAi();
  expect(mockClient.setConsent).toHaveBeenCalledWith(true);
  expect(needsAiConsent('make it blue')).toBe(false);
  expect(sendMessage('make it blue')).toBe(true);
  expect(mockClient.chat).toHaveBeenCalledWith('make it blue');
});
