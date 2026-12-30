// A shapeshift://pair link while the phone is paired already.
import { Alert } from 'react-native';
import { openPairLink } from '../src/state/pair-link';
import { update } from '../src/state/store';

const mockPair = jest.fn();
const mockStart = jest.fn(async () => {});
jest.mock('../src/state/connection', () => ({ startStudio: () => mockStart() }));
jest.mock('../src/state/presentation', () => ({ pair: (...a: unknown[]) => mockPair(...a) }));
jest.mock('../src/demo', () => ({ isDemoUrl: (url: string) => url === 'demo://shapeshift' }));

describe('a pairing link opened outside the Studio', () => {
  const link = { url: 'wss://other.example', token: 'tok' };
  let alert: jest.SpyInstance;
  beforeEach(() => {
    jest.clearAllMocks();
    alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    update({ paired: true, pairing: false, url: 'ws://10.0.0.2:8787' });
  });
  afterEach(() => {
    alert.mockRestore();
    update({ paired: false, pairing: false, url: null });
  });

  it('asks before it replaces the pairing, naming both computers', async () => {
    await openPairLink(link);
    expect(mockPair).not.toHaveBeenCalled();
    const [, detail, buttons] = alert.mock.calls[0];
    expect(detail).toMatch(/ws:\/\/10\.0\.0\.2:8787.*wss:\/\/other\.example/);
    buttons.find((b: { text: string }) => b.text === 'Pair').onPress();
    expect(mockPair).toHaveBeenCalledWith(link.url, link.token);
  });

  it('waits until the Studio knows whether it is paired: the link may have started the app', async () => {
    update({ paired: false, url: null });
    mockStart.mockImplementationOnce(async () => {
      await Promise.resolve(); // it reads storage
      update({ paired: true, url: 'ws://10.0.0.2:8787' });
    });
    await openPairLink(link);
    expect(alert).toHaveBeenCalled();
    expect(mockPair).not.toHaveBeenCalled();
  });

  it.each([
    ['not paired', { paired: false }],
    ['paired, with no address known', { url: null }],
    ['the same computer', { url: link.url }],
    ['only the demo', { url: 'demo://shapeshift' }],
    ['on the pairing screen', { pairing: true }],
  ])('pairs at once: %s', async (_name, state) => {
    update(state);
    await openPairLink(link);
    expect(alert).not.toHaveBeenCalled();
    expect(mockPair).toHaveBeenCalledWith(link.url, link.token);
  });
});
