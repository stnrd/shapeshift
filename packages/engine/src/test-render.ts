// Pre-check 2: runs the target's test bundle on the compiled plugins, in a worker thread, so code
// that never returns can be stopped.
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';
import type { TestRender } from './problem.ts';

const WORKER = fileURLToPath(new URL('./worker.ts', import.meta.url));

export async function testRender(bundle: string, plugins: { name: string; code: string }[], { timeoutMs = 5000 } = {}): Promise<TestRender> {
  const t0 = Date.now();
  const worker = new Worker(WORKER, { workerData: { bundle, plugins }, stdout: true, stderr: true });
  try {
    return await new Promise((done, fail) => {
      const timer = setTimeout(
        () =>
          done({
            ok: false,
            ms: Date.now() - t0,
            screens: {},
            nativeCalls: [],
            problems: [
              {
                kind: 'timeout',
                message: `Rendering or pressing a button did not finish within ${timeoutMs} ms (infinite loop?). On the phone this freezes the app.`,
              },
            ],
          }),
        timeoutMs,
      );
      worker.once('message', (r: Omit<TestRender, 'ms'>) => {
        clearTimeout(timer);
        done({ ...r, ms: Date.now() - t0 });
      });
      worker.once('error', (e) => {
        clearTimeout(timer);
        fail(e);
      });
    });
  } finally {
    await worker.terminate();
  }
}
