// Persistent storage for the Studio, on AsyncStorage v3. Two separate databases:
//   shapeshift-device  the device link: pairing secret, host URL, device id, plugin code cache
//                      (code:<hash>), the committed (last-known-good) plugin set
//   shapeshift-data    the user's app data written by plugins through useData (packages/runtime data records)
// Later: MMKV for speed, and the secret in the Keychain (docs/security.md).
import { createAsyncStorage } from '@react-native-async-storage/async-storage';
import type { DataBackend, DeviceStore } from '@shapeshift/runtime';

const deviceDb = createAsyncStorage('shapeshift-device');
const dataDb = createAsyncStorage('shapeshift-data');

export const deviceStore: DeviceStore = {
  get: (key) => deviceDb.getItem(key),
  set: (key, value) => deviceDb.setItem(key, value),
};

// The data store loads everything once at start (synchronous reads in render), then writes through.
export const dataBackend: DataBackend = {
  async load() {
    const keys = await dataDb.getAllKeys();
    if (!keys.length) return {};
    const all = await dataDb.getMany(keys);
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(all)) if (v != null) out[k] = v;
    return out;
  },
  save: (key, raw) => dataDb.setItem(key, raw),
  remove: (key) => dataDb.removeItem(key),
};

export async function resetEverything() {
  await Promise.all([deviceDb.clear(), dataDb.clear()]);
}
