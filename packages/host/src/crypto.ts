// The host's half of the link's crypto, on node:crypto. Must give the same result as sign in
// packages/runtime (pure JS on the phone); test/crypto.test.ts checks that.
import { createHmac } from 'node:crypto';

/** HMAC-SHA256 in hex. Signs `hello:<nonce>:<deviceId>` (device) and `code:<hash>` (host). */
export const sign = (secret: string, msg: string) => createHmac('sha256', secret).update(msg).digest('hex');
