// createEngine(): one call from source to code that can be shipped. Every plugin is compiled once,
// and what is checked is exactly the code that comes back. build() takes a project folder with
// plugins, buildCard() one component as text.
import { existsSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { buildCard, type CardOptions } from './card.ts';
import { compilePlugin, type CompiledPlugin, type CompileOptions, type NativeManifest } from './compiler.ts';
import type { Problem } from './problem.ts';
import type { Target } from './target.ts';
import { testRender } from './test-render.ts';
import { typecheck } from './typecheck.ts';

export interface BuildOptions {
  /** The project folder: its plugins are plugins/<name>/index.tsx. */
  dir: string;
  /** The native modules the code may import: name -> version. Default: none. */
  nativeManifest?: NativeManifest;
  /** Also type check and test render. Default: on. */
  check?: boolean;
  /** How long the test render may take. */
  timeoutMs?: number;
}

export type BuiltPlugin = ({ ok: true } & CompiledPlugin) | { ok: false; problems: Problem[] };

export interface Build {
  /** Nothing was found wrong. */
  ok: boolean;
  /** Every plugin folder: its compiled code, or why it doesn't compile. A plugin that compiles can still have `problems`. */
  plugins: Record<string, BuiltPlugin>;
  /** Everything found: compile problems, then types, then the test render. */
  problems: Problem[];
  /** Slot -> visible text, after the first render and after the interactions. */
  screens: Record<string, string>;
  nativeCalls: string[];
  ms: { total: number; compile: number; types: number; render: number };
}

export type Engine = ReturnType<typeof createEngine>;

const ENTRIES = ['index.tsx', 'index.ts', 'index.jsx', 'index.js'];

async function compile(dir: string, name: string, target: Target, nativeManifest: NativeManifest): Promise<BuiltPlugin> {
  const entry = ENTRIES.map((f) => join(dir, 'plugins', name, f)).find(existsSync);
  if (!entry) return { ok: false, problems: [{ kind: 'compile', plugin: name, message: `plugins/${name} has no index.tsx` }] };
  try {
    return { ok: true, ...(await compilePlugin(entry, target, { nativeManifest })) };
  } catch (e) {
    const problems = (e as { problems?: Problem[] }).problems ?? [{ kind: 'compile', message: String((e as Error).message) }];
    return { ok: false, problems: problems.map((p) => ({ plugin: name, ...p })) };
  }
}

export function createEngine({ target }: { target: Target }) {
  return {
    /** Compile one plugin. Throws a CompileError or ImportError with the problems. */
    compile: (entry: string, options?: CompileOptions) => compilePlugin(entry, target, options),

    /** Make what the checks need (the first time ~10 s), so the first build() doesn't have to. */
    async prepare() {
      await target.testBundle();
    },

    /** Compile one component and check it with the surface's examples. Throws only for a wrong surface or when the checks themselves can't run. */
    buildCard: (options: CardOptions) => buildCard(target, options),

    /** Compile the plugins of a project and check them. Throws only when the checks themselves can't run. */
    async build({ dir, nativeManifest = {}, check = true, timeoutMs }: BuildOptions): Promise<Build> {
      const t0 = Date.now();
      const project = resolve(dir);
      const folder = join(project, 'plugins');
      const names = existsSync(folder)
        ? readdirSync(folder, { withFileTypes: true })
            .filter((d) => d.isDirectory())
            .map((d) => d.name)
            .sort()
        : [];
      const plugins = Object.fromEntries(await Promise.all(names.map(async (name) => [name, await compile(project, name, target, nativeManifest)] as const)));
      const compiled = Object.entries(plugins).flatMap(([name, p]) => (p.ok ? [{ name, code: p.code }] : []));
      const problems = Object.values(plugins).flatMap((p) => (p.ok ? [] : p.problems));
      const ms = { total: 0, compile: Date.now() - t0, types: 0, render: 0 };
      const done = (rest: Pick<Build, 'screens' | 'nativeCalls'>): Build => ({ ok: !problems.length, plugins, problems, ...rest, ms: { ...ms, total: Date.now() - t0 } });
      if (!check || !existsSync(folder)) return done({ screens: {}, nativeCalls: [] });

      const [types, render] = await Promise.all([typecheck(project, target.types()), target.testBundle().then((bundle) => testRender(bundle, { plugins: compiled }, timeoutMs === undefined ? {} : { timeoutMs }))]);
      problems.push(...types.problems, ...render.problems);
      Object.assign(ms, { types: types.ms, render: render.ms });
      return done({ screens: render.screens, nativeCalls: render.nativeCalls });
    },
  };
}
