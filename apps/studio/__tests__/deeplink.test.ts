import { parsePairLink } from '../src/platform/deeplink';

test('parses the link shapeshift serve prints', () => {
  expect(parsePairLink('shapeshift://pair?url=ws%3A%2F%2Flocalhost%3A8787&token=abc123')).toEqual({
    url: 'ws://localhost:8787',
    token: 'abc123',
  });
});

test('rejects other links and incomplete or non-websocket ones', () => {
  expect(parsePairLink(null)).toBeNull();
  expect(parsePairLink('https://example.com/?url=ws://x&token=y')).toBeNull();
  expect(parsePairLink('shapeshift://pair?url=ws%3A%2F%2Fx')).toBeNull();
  expect(parsePairLink('shapeshift://pair?url=http%3A%2F%2Fx&token=y')).toBeNull();
});

test('accepts wss, a slash before the query and any case in the scheme; decodes + as a space', () => {
  expect(parsePairLink('SHAPESHIFT://pair/?url=wss%3A%2F%2Fmy.host&token=a+b')).toEqual({ url: 'wss://my.host', token: 'a b' });
});

test('rejects a link it cannot decode', () => {
  expect(parsePairLink('shapeshift://pair?url=ws%3A%2F%2Fx&token=y&name=%E0%A4%A')).toBeNull();
});
