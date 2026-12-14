// The user's app data (what plugins write through useData), in the shapeshift-data AsyncStorage
// database. Shared with an exported app, which keeps the same database name and key format so data
// handed over from the Studio reads the same (docs/export.md §4.6). The Studio's own storage (the
// device link) is in ./storage.
import { createAsyncStorage } from '@react-native-async-storage/async-storage';
import type { DataBackend } from '@shapeshift/runtime/core';

export const dataDb = createAsyncStorage('shapeshift-data');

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
