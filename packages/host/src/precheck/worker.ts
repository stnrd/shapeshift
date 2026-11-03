// Runs the pre-check bundle in a worker thread, so a plugin that never returns (infinite loop in
// render or a handler) can be stopped from the outside, like the watchdog will on the phone.
import { readFileSync } from 'node:fs';
import { parentPort, workerData } from 'node:worker_threads';

const { bundle, plugins } = workerData as { bundle: string; plugins: { name: string; code: string }[] };
new Function(readFileSync(bundle, 'utf8'))();
const { precheck } = (globalThis as unknown as { ShapeshiftPrecheck: { precheck: (o: { plugins: typeof plugins }) => Promise<unknown> } }).ShapeshiftPrecheck;
parentPort!.postMessage(await precheck({ plugins }));
