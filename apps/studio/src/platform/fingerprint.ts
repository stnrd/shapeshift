// What this Studio binary is. Sent in `hello`; the host rejects a device whose fingerprint differs
// from the workspace's shapeshift.json (the plugins were compiled and checked for this binary).
// Keep in sync with STUDIO_FINGERPRINT in spikes/runtime-proto/bin/shapeshift.js.
export const FINGERPRINT = {
  runtime: 'studio-0.1',
  rn: '0.88.1',
  hermes: '260318099.0.5',
  native: '', // native modules beyond RN core that plugins may import (none yet)
};
