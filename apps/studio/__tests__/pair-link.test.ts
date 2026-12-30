// A shapeshift://pair link while the phone is paired already: the Studio asks before it replaces
// the computer (the plugin's pair-link.ts decides, the link pairs).
import { Alert } from 'react-native';
import type { HostService } from '@shapeshift/runtime';
import { openPairLink } from '../../../packages/host/studio-seed/plugins/@studio/pair-link';
import { update } from '../../../packages/host/studio-seed/plugins/@studio/store';

const mockPair = jest.fn();
const mockHost = { pair: (...a: unknown[]) => mockPair(...a), state: { demoUrl: 'demo://shapeshift' } } as unknown as HostService;
jest.mock('../../../packages/host/studio-seed/plugins/@studio/link', () => ({
  getHost: () => mockHost,
  bindHost: () => {},
}));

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

  it('asks before it replaces the pairing, naming both computers', () => {
    openPairLink(link);
    expect(mockPair).not.toHaveBeenCalled();
    const [, detail, buttons] = alert.mock.calls[0];
    expect(detail).toMatch(/ws:\/\/10\.0\.0\.2:8787.*wss:\/\/other\.example/);
    buttons.find((b: { text: string }) => b.text === 'Pair').onPress();
    expect(mockPair).toHaveBeenCalledWith(link.url, link.token);
  });

  it.each([
    ['not paired', { paired: false }],
    ['paired, with no address known', { url: null }],
    ['the same computer', { url: link.url }],
    ['only the demo', { url: 'demo://shapeshift' }],
    ['on the pairing screen', { pairing: true }],
  ])('pairs at once: %s', (_name, state) => {
    update(state);
    openPairLink(link);
    expect(alert).not.toHaveBeenCalled();
    expect(mockPair).toHaveBeenCalledWith(link.url, link.token);
  });
});
