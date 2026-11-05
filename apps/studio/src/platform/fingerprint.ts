// What this Studio binary is. Sent in `hello`; the host rejects a device whose fingerprint differs
// from the workspace's shapeshift.json (the plugins were compiled and checked for this binary).
// Keep in sync with STUDIO_FINGERPRINT in packages/host/src/cli.ts.
export const FINGERPRINT = {
  runtime: 'studio-0.1',
  rn: '0.88.1',
  hermes: '260318099.0.5',
  // Native modules beyond RN core that plugins may import (NATIVE_MANIFEST in the host's cli.ts).
  native: 'react-native-vision-camera@5.2.4,react-native-vision-camera-barcode-scanner@5.2.4',
};
