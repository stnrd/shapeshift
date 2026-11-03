// The pairing QR code `shapeshift serve` prints. It holds the same shapeshift://pair link as the
// text below it; the phone's camera opens it in the Studio, which pairs (apps/studio/src/platform/deeplink.ts).
import QRCode from 'qrcode';

/** `text` as a QR code drawn with half-block characters, two modules per terminal line. */
export async function terminalQr(text: string): Promise<string> {
  const qr = await QRCode.toString(text, { type: 'terminal', small: true, errorCorrectionLevel: 'L' });
  // The renderer ends with a line holding only colour resets; drop lines with nothing visible.
  const lines = qr.split('\n');
  while (lines.length && !lines.at(-1)!.replace(/\x1b\[[0-9;]*m/g, '').trim()) lines.pop();
  return lines.join('\n');
}
