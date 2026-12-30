// A shapeshift://pair link while the phone is paired already.
import { Alert } from 'react-native';
import { createStubLink, EMPTY_LINK_STATE } from '@shapeshift/runtime';
import { setLink } from '../src/state/link';
import { openPairLink } from '../src/state/pair-link';
import { update } from '../src/state/store';

const mockPair = jest.fn();
jest.mock('../src/state/bind', () => ({ pair: (...a: unknown[]) => mockPair(...a) }));

// The link knows whether the phone is on the demo; the pairing form itself is the store's.
let demo = false;
const setDemo = (on: boolean) => {
  demo = on;
  setLink({ ...createStubLink(), state: () => ({ ...EMPTY_LINK_STATE, demo }) });
};

describe('a pairing link opened outside the Studio', () => {
  const link = { url: 'wss://other.example', token: 'tok' };
  let alert: jest.SpyInstance;
  beforeEach(() => {
    jest.clearAllMocks();
    setDemo(false);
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

  it.each([
    ['not paired', { paired: false }, false],
    ['paired, with no address known', { url: null }, false],
    ['the same computer', { url: link.url }, false],
    ['only the demo', {}, true],
    ['on the pairing screen', { pairing: true }, false],
  ])('pairs at once: %s', async (_name, state, onDemo) => {
    update(state);
    setDemo(onDemo);
    await openPairLink(link);
    expect(alert).not.toHaveBeenCalled();
    expect(mockPair).toHaveBeenCalledWith(link.url, link.token);
  });
});
