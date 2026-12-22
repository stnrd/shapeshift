import { shownAddress, toSocketUrl } from '../src/platform/address';

test.each([
  ['192.168.1.5:8787', 'ws://192.168.1.5:8787'],
  ['  192.168.1.5:8787\n', 'ws://192.168.1.5:8787'],
  ['192.168.1.5', 'ws://192.168.1.5:8787'],
  ['my-mac.local:9000', 'ws://my-mac.local:9000'],
  ['[fd00::5]:8787', 'ws://[fd00::5]:8787'],
  // what phones make of it when copying
  ['http://192.168.1.5:8787/', 'ws://192.168.1.5:8787'],
  ['http://192.168.1.5', 'ws://192.168.1.5:8787'],
  ['http://ws://192.168.1.5:8787', 'ws://192.168.1.5:8787'],
  ['http://wss://my.host', 'wss://my.host'],
  // full URLs still work
  ['ws://192.168.1.5:8787', 'ws://192.168.1.5:8787'],
  ['WS://my.host', 'ws://my.host'],
  ['wss://my.host/studio', 'wss://my.host/studio'],
  ['https://my.host', 'wss://my.host'],
])('reads %j as %s', (typed, url) => {
  expect(toSocketUrl(typed)).toBe(url);
});

test.each(['', '   ', 'ws://', 'demo://shapeshift', 'shapeshift://pair?url=x', 'my host', '1.2.3.4:port', '1.2.3.4:0', '1.2.3.4:99999', 'fd00::5'])('refuses %j', (typed) => {
  expect(toSocketUrl(typed)).toBeNull();
});

test('shows a URL without ws://, and keeps what is needed to read it back', () => {
  expect(shownAddress('ws://192.168.1.5:8787')).toBe('192.168.1.5:8787');
  for (const url of ['wss://my.host', 'ws://my.host']) expect(shownAddress(url)).toBe(url);
});
