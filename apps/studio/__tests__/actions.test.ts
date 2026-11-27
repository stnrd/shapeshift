// What the UI can do, with a fake connection to the host.
import { Alert } from 'react-native';
import { launchCamera, launchImageLibrary } from 'react-native-image-picker';
import { Images } from 'react-native-nitro-image';
import { answerQuestion, attachImages, attachPasted, closeSheet, commandSuggestions, goTo, isCommand, removeAttachment, sendMessage, stop, undo } from '../src/state/actions';
import { handleHostEvent } from '../src/state/events';
import { getState, update, type Item } from '../src/state/store';

const mockClient = { chat: jest.fn(), answer: jest.fn(), undo: jest.fn(), reset: jest.fn(), stop: jest.fn(), command: jest.fn() };
let mockOnline = true;
jest.mock('../src/state/connection', () => ({ getClient: () => (mockOnline ? mockClient : null), unpairPhone: jest.fn() }));

const question = (questionId: string, state: 'open' | 'sent' | 'closed'): Item => ({ kind: 'question', id: questionId, questionId, turn: 1, title: 'Questions', fields: [], state, at: 0 });

beforeEach(() => {
  mockOnline = true;
  jest.clearAllMocks();
  update({ items: [], progress: null, undoId: 'aaa', link: 'connected', hostCommands: [], toast: null, attachments: [], sheet: { open: true, tab: 'checkpoints' } });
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

// A fake nitro-image Image: encodes to the bytes of its format name, so the test can see which one was sent.
const fakeImage = (width: number, height: number, pngBytes = 3): any => ({
  width,
  height,
  resizeAsync: jest.fn(async (w: number, h: number) => fakeImage(w, h, pngBytes)),
  toEncodedImageDataAsync: jest.fn(async (format: string) => ({
    buffer: format === 'png' && pngBytes > 3 ? new ArrayBuffer(pngBytes) : new TextEncoder().encode(format).buffer,
    width,
    height,
    imageFormat: format,
  })),
});
const pasted = (n: number, type = 'image/png') => ({ fileName: `p${n}`, fileSize: 1, type, uri: `file:///tmp/p${n}` });

it('adds pasted images, scaled down, and sends them with the message', async () => {
  (Images.loadFromFileAsync as jest.Mock).mockResolvedValueOnce(fakeImage(3136, 1000)).mockResolvedValueOnce(fakeImage(800, 600));
  await attachPasted([pasted(1), pasted(2, 'image/jpeg')]);
  expect(Images.loadFromFileAsync).toHaveBeenCalledWith('/tmp/p1');
  const [a, b] = getState().attachments;
  expect(a).toMatchObject({ uri: 'file:///tmp/p1', mime: 'image/png', base64: 'cG5n', width: 1568, height: 500 });
  expect(b).toMatchObject({ uri: 'file:///tmp/p2', mime: 'image/jpeg', base64: 'anBn', width: 800, height: 600 });
  sendMessage('like this');
  expect(mockClient.chat).toHaveBeenCalledWith('like this', [
    { id: a!.id, mime: 'image/png', data: 'cG5n' },
    { id: b!.id, mime: 'image/jpeg', data: 'anBn' },
  ]);
});

it('sends a pasted PNG that is too large as JPEG', async () => {
  (Images.loadFromFileAsync as jest.Mock).mockResolvedValueOnce(fakeImage(1000, 1000, 6 * 1024 * 1024));
  await attachPasted([pasted(1)]);
  expect(getState().attachments[0]).toMatchObject({ mime: 'image/jpeg', base64: 'anBn' });
});

it('leaves out pasted files that are not images, and keeps to 4 images', async () => {
  (Images.loadFromFileAsync as jest.Mock).mockImplementation(async () => fakeImage(100, 100));
  await attachPasted([pasted(1), pasted(2, 'application/pdf'), pasted(3), pasted(4), pasted(5), pasted(6)]);
  expect(getState().attachments).toHaveLength(4);
  expect(getState().items.at(-1)).toMatchObject({ kind: 'notice', text: 'Only images can be added to a message.' });
  await attachPasted([pasted(7)]);
  expect(getState().items.at(-1)).toMatchObject({ kind: 'notice', text: 'You can add up to 4 images to a message.' });
  (Images.loadFromFileAsync as jest.Mock).mockReset();
});

it('says so when a pasted image cannot be read', async () => {
  (Images.loadFromFileAsync as jest.Mock).mockRejectedValueOnce(new Error('not an image'));
  await attachPasted([pasted(1)]);
  expect(getState().attachments).toEqual([]);
  expect(getState().items.at(-1)).toMatchObject({ kind: 'notice', text: 'Adding the image failed: not an image' });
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
