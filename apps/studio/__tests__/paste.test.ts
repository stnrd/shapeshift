// Scaling and encoding pasted images.
import { fitSize, toBase64 } from '../src/platform/paste';

const bytes = (s: string) => new TextEncoder().encode(s).buffer;

it('encodes base64 like the standard, with padding', () => {
  for (const s of ['', 'f', 'fo', 'foo', 'foob', 'fooba', 'foobar']) expect(toBase64(bytes(s))).toBe(Buffer.from(s).toString('base64'));
  const all = new Uint8Array(256).map((_, i) => i);
  expect(toBase64(all.buffer)).toBe(Buffer.from(all).toString('base64'));
});

it('scales the longest side down to 1568 and never up', () => {
  expect(fitSize(3136, 1000)).toEqual({ width: 1568, height: 500 });
  expect(fitSize(1179, 2556)).toEqual({ width: 723, height: 1568 });
  expect(fitSize(800, 600)).toEqual({ width: 800, height: 600 });
});
