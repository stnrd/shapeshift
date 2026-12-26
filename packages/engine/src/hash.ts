import { createHash } from 'node:crypto';

/**
 * Content address of compiled plugin code: SHA-256, first 16 hex characters. Must give the same
 * result as contentHash in packages/runtime (pure JS on the phone); packages/host/test/crypto.test.ts
 * checks that.
 */
export const contentHash = (code: string) => createHash('sha256').update(code).digest('hex').slice(0, 16);
