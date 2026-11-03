// The pairing QR code: drawn for the pairing link.
import { describe, expect, it } from 'vitest';
import { terminalQr } from '../src/qr.ts';

describe('pairing QR code', () => {
  it('draws a code for the link, different per link', async () => {
    const link = (token: string) => `shapeshift://pair?url=${encodeURIComponent('ws://192.168.1.5:8787')}&token=${token}`;
    const a = await terminalQr(link('0'.repeat(32)));
    const b = await terminalQr(link('f'.repeat(32)));
    expect(a.split('\n').length).toBeGreaterThan(10);
    expect(a).toMatch(/[▀▄█]/);
    expect(a).not.toBe(b);
  });
});
