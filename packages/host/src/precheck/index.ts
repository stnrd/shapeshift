// Pre-checks that run on the host before a new version is pushed to the phone:
//   1. typecheck(workspace)   TypeScript against the real React Native types   (typecheck.ts)
//   2. smoke(plugins)         render + interact with the real React Native JS  (smoke.ts, in a worker)
// The smoke bundle also runs on Hermes, the phone's engine (not wired into the tests here yet).
// precheckWorkspace() runs both in parallel on the plugins of a workspace.
import { existsSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';
import { compilePlugin, type CompileOptions } from '../compiler.ts';
import { buildRnHost, DEFAULT_BUNDLE } from './build.ts';
import { typecheck } from './typecheck.ts';
import type { PrecheckProblem, PrecheckResult, SmokeResult } from './types.ts';

export { typecheck };

export type { PrecheckProblem, PrecheckResult, SmokeResult } from './types.ts';

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));
const RUNTIME_SRC = dirname(fileURLToPath(import.meta.resolve('@shapeshift/runtime')));
const filesIn = (dir: string) => readdirSync(dir, { withFileTypes: true }).filter((d) => d.isFile()).map((d) => join(dir, d.name));

/**
 * The bundle depends on the Studio's react-native version and on the runtime, so in production it
 * is built once per Studio release. Here: rebuilt when a runtime or pre-check source is newer.
 */
export async function ensureBundle(outfile = DEFAULT_BUNDLE) {
  const built = existsSync(outfile) ? statSync(outfile).mtimeMs : 0;
  const sources = [...filesIn(RUNTIME_SRC), here('./smoke.ts'), here('./entry.ts'), here('./build.ts'), ...filesIn(here('./native'))];
  if (sources.some((f) => statSync(f).mtimeMs > built)) await buildRnHost({ outfile });
  return outfile;
}

export async function smoke(plugins: { name: string; code: string }[], { timeoutMs = 5000 } = {}): Promise<SmokeResult> {
  const bundle = await ensureBundle();
  const t0 = Date.now();
  const worker = new Worker(here('./worker.ts'), { workerData: { bundle, plugins }, stdout: true, stderr: true });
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
      worker.once('message', (r: Omit<SmokeResult, 'ms'>) => {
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

export async function precheckWorkspace(dir: string, opts: CompileOptions & { timeoutMs?: number } = {}): Promise<PrecheckResult> {
  const ws = resolve(dir);
  const names = readdirSync(join(ws, 'plugins'), { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name);
  const t0 = Date.now();
  const compiled = await Promise.all(
    names.map(async (name) => {
      try {
        return { name, code: (await compilePlugin(join(ws, 'plugins', name, 'index.tsx'), opts)).code };
      } catch (e) {
        return { name, error: e as Error & { problems?: PrecheckProblem[] } };
      }
    }),
  );
  const compileProblems = compiled.flatMap((c) =>
    'error' in c ? (c.error.problems ?? [{ kind: 'compile', message: String(c.error.message) }]).map((p) => ({ plugin: c.name, ...p })) : [],
  );
  const [types, render] = await Promise.all([
    typecheck(ws),
    smoke(
      compiled.flatMap((c) => ('code' in c ? [{ name: c.name, code: c.code }] : [])),
      opts,
    ),
  ]);
  const problems = [...compileProblems, ...types.problems, ...render.problems];
  return {
    ok: problems.length === 0,
    problems,
    screens: render.screens,
    nativeCalls: render.nativeCalls,
    ms: { total: Date.now() - t0, types: types.ms, render: render.ms },
  };
}
