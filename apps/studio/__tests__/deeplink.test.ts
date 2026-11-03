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
