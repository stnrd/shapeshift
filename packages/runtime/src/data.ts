// Versioned app data, with a data rollback policy. No Node APIs: runs on Hermes.
//
// Plugins store user data with  useData(key, { version, initial, migrate })  from @shapeshift/runtime.
// Every record carries the schema version that wrote it:
//
//   data:<key>       { v, data, at, by }    the current record
//   snap:<key>:<v>   { v, data, at, by }    copy taken just before the record was migrated past v
//
// Each app (host project) has its own records: with a scope set (setScope, the project id)
// they are stored as  w/<scope>/data:<key>  and  w/<scope>/snap:<key>:<v>. Records without a scope
// are from before projects; the first scope that is set takes them over.
//
// Rules (the policy):
//   - Code rollback keeps the data. Data is never deleted or rewritten by a rollback.
//   - Older record, newer plugin: migrate step by step (migrate[2], migrate[3], ...). The old record
//     is snapshotted first. A failing migration leaves the stored data untouched.
//   - Newer record, older plugin (after a rollback): the plugin may not read or write it. The
//     runtime shows a notice instead of the plugin, with "restore the data from before the update"
//     when a snapshot of the plugin's version exists. Nothing crashes, nothing is overwritten.
//   - Shapes must be JSON. A plugin that changes the shape must raise `version` and add a step.

import type { LoaderEvent } from '@shapeshift/protocol';

export const NEWER_DATA = 'SHAPESHIFT_NEWER_DATA';

export class NewerDataError extends Error {
  readonly code = NEWER_DATA;
  constructor(
    readonly key: string,
    readonly stored: number,
    readonly known: number,
  ) {
    super(`"${key}" was saved by a newer version of this app (data version ${stored}); this version understands up to ${known}.`);
    this.name = 'NewerDataError';
  }
}

export const isNewerDataError = (e: unknown): e is NewerDataError =>
  !!e && typeof e === 'object' && (e as { code?: unknown }).code === NEWER_DATA;

/** Where records live: in memory for tests, AsyncStorage or MMKV on the phone. */
export interface DataBackend {
  load(): Record<string, string> | null | undefined | Promise<Record<string, string> | null | undefined>;
  save(key: string, raw: string): void | Promise<void>;
  remove(key: string): void | Promise<void>;
}

export interface DataRecord<T = unknown> {
  v: number;
  data: T;
  at: number;
  /** Name of the plugin that wrote it, if known. */
  by: string | null;
}

export type SetValue<T> = (next: T | ((prev: T) => T)) => void;

export interface DataOptions<T> {
  version?: number;
  initial?: T;
  /** migrate[n] converts data of version n-1 into version n. */
  migrate?: Record<number, (previous: any) => unknown>;
}

type HandleStatus = 'ok' | 'stale' | 'newer' | 'error';

/** One (key, version) as seen by one plugin version. */
export interface DataHandle<T = unknown> {
  readonly key: string;
  readonly version: number;
  status: HandleStatus;
  error: Error | null;
  value: T;
  refresh(allowMigrate?: boolean): void;
  get: () => T;
  set: SetValue<T>;
  subscribe: (fn: () => void) => () => void;
}

export interface MemoryBackend extends DataBackend {
  map: Map<string, string>;
}

export function memoryBackend(seed: Record<string, string> = {}): MemoryBackend {
  const map = new Map(Object.entries(seed));
  return {
    map,
    load: () => Object.fromEntries(map),
    save: (k, v) => {
      map.set(k, v);
    },
    remove: (k) => {
      map.delete(k);
    },
  };
}

export type Data = ReturnType<typeof createData>;

export function createData({
  backend = memoryBackend(),
  emit = () => {},
}: { backend?: DataBackend | undefined; emit?: (e: LoaderEvent) => void } = {}) {
  let records: Map<string, string> | null = null; // loaded once, so reads stay synchronous for React
  const subs = new Map<string, Set<() => void>>();
  const handles = new Map<string, DataHandle<any>>(); // `${key}@${version}` -> handle
  const pendingWrites: Promise<unknown>[] = [];

  const ready: Promise<void> = Promise.resolve(backend.load()).then((all) => {
    records = new Map(Object.entries(all ?? {}));
  });

  let scope: string | null = null; // the app (project) whose records are read and written
  const stored = (k: string) => (scope === null ? k : `w/${scope}/${k}`);

  function loaded(): Map<string, string> {
    if (!records) throw new Error('data store used before it was loaded (await data.ready)');
    return records;
  }
  function read<T = unknown>(k: string): DataRecord<T> | null {
    const raw = loaded().get(stored(k));
    return raw == null ? null : (JSON.parse(raw) as DataRecord<T>);
  }
  function save(full: string, raw: string) {
    loaded().set(full, raw);
    pendingWrites.push(
      Promise.resolve(backend.save(full, raw)).catch((e: unknown) => emit({ type: 'data-write-failed', key: full, error: String(e) })),
    );
  }
  function write(k: string, value: DataRecord) {
    save(stored(k), JSON.stringify(value));
  }
  function notify(key: string) {
    // Handles of plugin versions that are no longer mounted stay in the map; they must not act
    // (e.g. migrate a just-restored record forward again), so migration waits for a real read.
    for (const h of handles.values()) if (h.key === key) h.refresh(false);
    for (const fn of [...(subs.get(key) ?? [])]) fn();
  }

  function checkConfig(key: string, version: number, migrate: DataOptions<unknown>['migrate']) {
    if (!Number.isInteger(version) || version < 1) {
      throw new Error(`useData("${key}"): version must be a whole number >= 1 (got ${version})`);
    }
    for (let n = 2; n <= version; n++) {
      if (typeof migrate?.[n] !== 'function') {
        throw new Error(`useData("${key}"): version is ${version}, so migrate[${n}] (data of version ${n - 1} -> ${n}) is required`);
      }
    }
  }

  function open<T>(key: string, options: DataOptions<T> = {}, by: string | null = null): DataHandle<T> {
    const { version = 1, initial = null as T, migrate = {} } = options;
    checkConfig(key, version, migrate);
    const id = `${key}@${version}`;
    const existing = handles.get(id) as DataHandle<T> | undefined;
    if (existing) {
      if (existing.status === 'stale') existing.refresh(true);
      return existing;
    }

    const handle: DataHandle<T> = {
      key,
      version,
      status: 'ok',
      error: null,
      value: initial,
      refresh(allowMigrate = true) {
        const rec = read<T>('data:' + key);
        this.error = null;
        if (!rec) {
          this.status = 'ok';
          this.value = initial;
          return;
        }
        if (rec.v === version) {
          this.status = 'ok';
          this.value = rec.data;
          return;
        }
        if (rec.v > version) {
          this.status = 'newer';
          this.error = new NewerDataError(key, rec.v, version);
          return;
        }
        if (!allowMigrate) {
          this.status = 'stale';
          return;
        }
        // Older record: migrate step by step, snapshot first, write only if every step succeeds.
        let data: unknown = rec.data;
        try {
          for (let n = rec.v + 1; n <= version; n++) data = migrate[n]!(data);
          JSON.stringify(data);
        } catch (e) {
          const message = String((e as Error)?.message ?? e);
          this.status = 'error';
          this.error = new Error(
            `useData("${key}"): migrating data from version ${rec.v} to ${version} failed: ${message}. The stored data was not changed.`,
          );
          emit({ type: 'data-migration-failed', key, from: rec.v, to: version, error: message });
          return;
        }
        write(`snap:${key}:${rec.v}`, rec);
        write('data:' + key, { v: version, data, at: Date.now(), by });
        emit({ type: 'data-migrated', key, from: rec.v, to: version });
        this.status = 'ok';
        this.value = data as T;
      },
      get: () => {
        if (handle.status === 'stale') handle.refresh(true);
        if (handle.status !== 'ok') throw handle.error;
        return handle.value;
      },
      set: (next) => {
        if (handle.status === 'stale') handle.refresh(true);
        if (handle.status !== 'ok') {
          emit({ type: 'data-write-blocked', key, status: handle.status });
          throw handle.error;
        }
        const value = typeof next === 'function' ? (next as (prev: T) => T)(handle.value) : next;
        write('data:' + key, { v: version, data: value, at: Date.now(), by });
        notify(key);
      },
      subscribe: (fn) => {
        let set = subs.get(key);
        if (!set) subs.set(key, (set = new Set()));
        set.add(fn);
        return () => {
          set.delete(fn);
        };
      },
    };
    handles.set(id, handle);
    handle.refresh();
    return handle;
  }

  return {
    ready,
    open,
    flush: () => Promise.all(pendingWrites.splice(0)),
    record: <T = unknown>(key: string) => read<T>('data:' + key),
    snapshots: (key: string) =>
      [...loaded().keys()].filter((k) => k.startsWith(stored(`snap:${key}:`))).map((k) => JSON.parse(loaded().get(k)!) as DataRecord),
    /** The app whose records are read and written (null: the records from before projects). */
    get scope() {
      return scope;
    },
    /**
     * Switch to the records of another app. Call with no plugin mounted (the device client unloads
     * them first). The first time a scope is set, records stored without one move into it.
     */
    setScope(next: string) {
      if (next === scope) return;
      if (scope === null) {
        for (const [k, raw] of [...loaded()]) {
          if (!k.startsWith('data:') && !k.startsWith('snap:')) continue;
          if (loaded().has(`w/${next}/${k}`)) continue; // never overwrite the app's own record
          save(`w/${next}/${k}`, raw);
          loaded().delete(k);
          pendingWrites.push(Promise.resolve(backend.remove(k)).catch(() => {}));
        }
      }
      scope = next;
      handles.clear();
    },
    /**
     * Delete the records of another app: its project is gone. Not the app in use, whose plugins
     * would write them again.
     */
    async removeScope(gone: string) {
      await ready;
      if (gone === scope) throw new Error(`the app data of "${gone}" is in use`);
      await Promise.all(pendingWrites.splice(0)); // so no write lands after the delete
      const keys = [...loaded().keys()].filter((k) => k.startsWith(`w/${gone}/`));
      for (const k of keys) loaded().delete(k);
      await Promise.all(keys.map((k) => backend.remove(k)));
    },
    /** Delete the current app's records whose key starts with `prefix`. Call with nothing mounted that uses them. */
    async removeKeys(prefix: string) {
      await ready;
      await Promise.all(pendingWrites.splice(0)); // so no write lands after the delete
      const starts = [stored('data:' + prefix), stored('snap:' + prefix)];
      const keys = [...loaded().keys()].filter((k) => starts.some((s) => k.startsWith(s)));
      for (const k of keys) loaded().delete(k);
      for (const [id, handle] of handles) if (handle.key.startsWith(prefix)) handles.delete(id);
      await Promise.all(keys.map((k) => backend.remove(k)));
    },
    /**
     * Restore the snapshot of `version` as the current record (the user chose "restore data from
     * before the update"). The record that is replaced is snapshotted too, so this can be undone.
     */
    restore(key: string, version: number) {
      const snap = read(`snap:${key}:${version}`);
      if (!snap) throw new Error(`no snapshot of "${key}" at version ${version}`);
      const cur = read('data:' + key);
      if (cur) write(`snap:${key}:${cur.v}`, cur);
      write('data:' + key, snap);
      emit({ type: 'data-restored', key, version, replaced: cur?.v });
      notify(key);
    },
    canRestore: (key: string, version: number) => !!read(`snap:${key}:${version}`),
    /**
     * Delete all app data, in memory and in the backend (the phone is reset). Waits for writes in
     * flight first so none of them lands after the delete. Call with no plugin mounted.
     */
    async clear() {
      await Promise.all(pendingWrites.splice(0));
      const keys = [...loaded().keys()];
      loaded().clear();
      handles.clear();
      await Promise.all(keys.map((k) => backend.remove(k)));
    },
  };
}
