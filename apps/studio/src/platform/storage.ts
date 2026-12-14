// Persistent storage for the Studio, on AsyncStorage v3. Two separate databases:
//   shapeshift-device  the device link: pairing secret, host URL, device id, plugin code cache
//                      (code:<hash>), the committed (last-known-good) plugin set
//   shapeshift-data    the user's app data written by plugins through useData (packages/runtime data records)
// Later: MMKV for speed, and the secret in the Keychain (docs/security.md).
import { createAsyncStorage } from '@react-native-async-storage/async-storage';
import type { DeviceStore } from '@shapeshift/runtime';
import { dataDb } from './data-storage';

export { dataBackend } from './data-storage';

const deviceDb = createAsyncStorage('shapeshift-device');

export const deviceStore: DeviceStore = {
  get: (key) => deviceDb.getItem(key),
  set: (key, value) => deviceDb.setItem(key, value),
};

export async function resetEverything() {
  await Promise.all([deviceDb.clear(), dataDb.clear()]);
}
