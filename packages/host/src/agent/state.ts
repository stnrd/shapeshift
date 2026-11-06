// A small JSON file an adapter keeps its own session records in (in its stateDir), so a rollback
// to a session from before a host restart still finds it.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

export function jsonState<T>(file: string) {
  const data: Record<string, T> = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
  return {
    get: (key: string): T | undefined => data[key],
    set(key: string, value: T) {
      data[key] = value;
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, JSON.stringify(data, null, 2));
    },
  };
}
