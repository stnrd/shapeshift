// After a push: did the phone crash on the new version? Watching starts before the push, because a
// crash can be reported before the push call returns; it ends when the turn has its answer.
import type { HostEvent } from './host.ts';

export type CrashEvent = Extract<HostEvent, { t: 'event' }>;

const isCrash = (e: HostEvent): e is CrashEvent => e.t === 'event' && (e.type === 'render-error' || e.type === 'load-failed');

export function watchCrashes(host: { on(fn: (e: HostEvent) => void): () => void }) {
  let crashes: CrashEvent[] = [];
  let wake: (() => void) | null = null;
  const off = host.on((e) => {
    if (!isCrash(e)) return;
    crashes.push(e);
    wake?.();
  });
  const of = (hashes: Set<string>) => crashes.filter((e) => !!e.hash && hashes.has(e.hash));
  return {
    /** Forget the crashes seen so far (the next version is about to be pushed). */
    clear() {
      crashes = [];
    },
    /** The crashes of code with one of `hashes`, waiting up to `ms` for the first one. */
    async crashesOf(hashes: Set<string>, ms: number): Promise<CrashEvent[]> {
      const deadline = Date.now() + ms;
      while (!of(hashes).length && Date.now() < deadline) {
        await new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, deadline - Date.now());
          wake = () => {
            clearTimeout(timer);
            resolve();
          };
        });
        wake = null;
      }
      return of(hashes);
    },
    stop: off,
  };
}
