// Images pasted into the chat input (copied in another app, a screenshot), through
// @mattermost/react-native-paste-input. It hands over temporary files, at full size; this scales
// each one down to IMAGE_MAX_SIDE and re-encodes it with react-native-nitro-image, like the picker
// does, which also drops the metadata. PNGs stay PNG (mockups keep their transparency) unless that
// is too large to send; everything else becomes JPEG.
//
// Pasting needs no permission: the user pastes with the system's own Paste, so iOS shows no
// "Allow Paste" prompt.
import type { PastedFile } from '@mattermost/react-native-paste-input';
import { Images } from 'react-native-nitro-image';
import { IMAGE_MAX_BYTES, IMAGE_MAX_SIDE } from '@shapeshift/runtime';
import type { PickedImage } from '../state/store';
import { newImageId, type PickResult } from './images';

const JPEG_QUALITY = 80;

/** The size an image of `width`×`height` is sent at: its longest side at most IMAGE_MAX_SIDE. */
export function fitSize(width: number, height: number): { width: number; height: number } {
  const scale = Math.min(1, IMAGE_MAX_SIDE / Math.max(width, height, 1));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

const filePath = (uri: string) => {
  const path = uri.replace(/^file:\/\/(localhost)?/, '');
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
};

/** The pasted files that are images, scaled down and encoded for a message; at most `max`. */
export async function loadPastedImages(files: PastedFile[], max: number): Promise<PickResult & { skipped: number }> {
  const pictures = files.filter((f) => f.type?.startsWith('image/'));
  const skipped = files.length - pictures.length;
  const images: PickedImage[] = [];
  try {
    for (const file of pictures.slice(0, max)) {
      const original = await Images.loadFromFileAsync(filePath(file.uri));
      const size = fitSize(original.width, original.height);
      const image = size.width === original.width && size.height === original.height ? original : await original.resizeAsync(size.width, size.height);
      let encoded = file.type === 'image/png' ? await image.toEncodedImageDataAsync('png') : null;
      let mime = 'image/png';
      if (!encoded || encoded.buffer.byteLength > IMAGE_MAX_BYTES) {
        encoded = await image.toEncodedImageDataAsync('jpg', JPEG_QUALITY);
        mime = 'image/jpeg';
      }
      images.push({ id: newImageId(), uri: file.uri, base64: toBase64(encoded.buffer), mime, width: image.width, height: image.height });
    }
  } catch (e) {
    return { problem: 'failed', message: String((e as Error)?.message ?? e), skipped };
  }
  return { images, skipped };
}

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/** Base64 of the bytes (standard alphabet, padded). */
export function toBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const out: string[] = [];
  let i = 0;
  for (; i + 2 < bytes.length; i += 3) {
    const n = (bytes[i]! << 16) | (bytes[i + 1]! << 8) | bytes[i + 2]!;
    out.push(ALPHABET[n >> 18]!, ALPHABET[(n >> 12) & 63]!, ALPHABET[(n >> 6) & 63]!, ALPHABET[n & 63]!);
  }
  if (i < bytes.length) {
    const n = (bytes[i]! << 16) | ((bytes[i + 1] ?? 0) << 8);
    out.push(ALPHABET[n >> 18]!, ALPHABET[(n >> 12) & 63]!, i + 1 < bytes.length ? ALPHABET[(n >> 6) & 63]! : '=', '=');
  }
  return out.join('');
}
