// The host (node:crypto) and the phone (pure JS in packages/runtime) must agree on hashes and MACs,
// or the phone refuses every piece of code the host sends.
import * as phone from '@shapeshift/runtime';
import { expect, it } from 'vitest';
import { contentHash } from '@shapeshift/engine';
import { sign } from '../src/crypto.ts';

const samples = ['', 'module.exports = 1', 'é 漢字 🙂\n'.repeat(100)];

it('content hash is the same on host and phone', () => {
  for (const s of samples) expect(contentHash(s)).toBe(phone.contentHash(s));
});

it('HMAC is the same on host and phone', () => {
  const secret = 'ab'.repeat(32);
  for (const s of samples) expect(sign(secret, 'code:' + s)).toBe(phone.sign(secret, 'code:' + s));
});
