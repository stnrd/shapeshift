// Images attached to a chat message (a mockup, a screenshot): checked and saved in the workspace,
// so the agent can look at them.
//
//   .shapeshift/attachments/<sha256>.<ext>   content-addressed; .shapeshift/ is not committed, so an
//                                            image is never part of a checkpoint, and a rollback or
//                                            fork still finds the images its conversation mentions
//
// The type is taken from the file's first bytes, not from what the phone says it is.
import { IMAGE_MAX_BYTES, IMAGE_MAX_COUNT, type ChatImage } from '@shapeshift/protocol';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/** A saved image, as the agent backends get it. */
export interface Attachment {
  /** The phone's id (ChatImage.id); the 'user' chat event echoes it. */
  id: string;
  /** Relative to the workspace, e.g. .shapeshift/attachments/3f2a….jpg */
  path: string;
  mime: 'image/jpeg' | 'image/png' | 'image/webp';
}

export const ATTACHMENTS_DIR = join('.shapeshift', 'attachments');

const ID = /^[A-Za-z0-9_-]{1,64}$/;
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;

/** The image type from the file's first bytes, or null for anything else. */
export function sniffImage(b: Buffer): { mime: Attachment['mime']; ext: string } | null {
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return { mime: 'image/jpeg', ext: 'jpg' };
  if (b.length >= 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return { mime: 'image/png', ext: 'png' };
  if (b.length >= 12 && b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return { mime: 'image/webp', ext: 'webp' };
  return null;
}

/**
 * Check and save the images of one chat message. What isn't a usable image is left out and
 * explained in `problems` (in English; the phone shows it as an error notice).
 */
export function saveAttachments(workspace: string, images: unknown): { saved: Attachment[]; problems: string[] } {
  const saved: Attachment[] = [];
  const problems: string[] = [];
  if (images === undefined) return { saved, problems };
  if (!Array.isArray(images)) return { saved, problems: ['The attached images could not be read.'] };
  if (images.length > IMAGE_MAX_COUNT) problems.push(`Only the first ${IMAGE_MAX_COUNT} images were used.`);
  const dir = join(workspace, ATTACHMENTS_DIR);
  for (const img of images.slice(0, IMAGE_MAX_COUNT) as Partial<ChatImage>[]) {
    const id = typeof img?.id === 'string' && ID.test(img.id) ? img.id : null;
    const data = typeof img?.data === 'string' ? img.data : '';
    // base64 is 4/3 the size: reject what is too large before decoding it.
    if (!id || !data || !BASE64.test(data)) {
      problems.push('An attached image could not be read.');
      continue;
    }
    if ((data.length * 3) / 4 > IMAGE_MAX_BYTES + 3) {
      problems.push(`An attached image is too large (at most ${IMAGE_MAX_BYTES / 1024 / 1024} MB).`);
      continue;
    }
    const bytes = Buffer.from(data, 'base64');
    const kind = sniffImage(bytes);
    if (!kind) {
      problems.push('An attached file is not a JPEG, PNG or WebP image.');
      continue;
    }
    const name = `${createHash('sha256').update(bytes).digest('hex').slice(0, 32)}.${kind.ext}`;
    mkdirSync(dir, { recursive: true });
    if (!existsSync(join(dir, name))) writeFileSync(join(dir, name), bytes);
    saved.push({ id, path: join(ATTACHMENTS_DIR, name), mime: kind.mime });
  }
  return { saved, problems };
}
