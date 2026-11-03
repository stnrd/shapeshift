// The host's half of the link's crypto, on node:crypto. Must give the same results as
// contentHash / sign in packages/runtime (pure JS on the phone); test/crypto.test.ts checks that.
import { createHash, createHmac } from 'node:crypto';

/** Content address of compiled plugin code: SHA-256, first 16 hex characters. */
export const contentHash = (code: string) => createHash('sha256').update(code).digest('hex').slice(0, 16);

/** HMAC-SHA256 in hex. Signs `hello:<nonce>:<deviceId>` (device) and `code:<hash>` (host). */
export const sign = (secret: string, msg: string) => createHmac('sha256', secret).update(msg).digest('hex');
