// buildView(): one component as text, e.g. written by the model in a chat, to checked code for a
// view. The component is a plain `export default function View(props)`; the target wraps it.
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { compilePlugin, type CompiledPlugin, type NativeManifest } from './compiler.ts';
import type { Problem, TestRender } from './problem.ts';
import { componentName, viewTypes, checkViewSpec, type ViewSpec } from './view-spec.ts';
import type { Target } from './target.ts';
import { testRender } from './test-render.ts';
import { typecheck } from './typecheck.ts';

export interface ViewOptions {
  /** What this view is called where it's loaded. A view with the same name replaces it. */
  name: string;
  /** The TSX. A Markdown code fence around it is taken off. */
  source: string;
  spec: ViewSpec;
  /** The native modules the view may import: name -> version. Default: none. */
  nativeManifest?: NativeManifest;
  /** Also type check and test render. Default: on. */
  check?: boolean;
  /** How long the test render may take. */
  timeoutMs?: number;
}

export interface ViewBuild {
  /** Nothing was found wrong. */
  ok: boolean;
  /** The code to load, or null when it doesn't compile. A view that compiles can still have `problems`. */
  plugin: Omit<CompiledPlugin, 'files'> | null;
  /** Lines and columns are those of the source. */
  problems: Problem[];
  /** 'example 1' -> visible text, after the first render and after the interactions. */
  screens: Record<string, string>;
  nativeCalls: string[];
  /** What the view did when everything in it was pressed. */
  actionCalls: NonNullable<TestRender['actionCalls']>;
  ms: { total: number; compile: number; types: number; render: number };
}

const FILE = 'view.tsx';
const ENTRY = 'index.tsx';

export async function buildView(target: Target, { name, source, spec, nativeManifest = {}, check = true, timeoutMs }: ViewOptions): Promise<ViewBuild> {
  if (!target.view) throw new Error(`The target "${target.id}" can't make views`);
  checkViewSpec(spec);
  const t0 = Date.now();
  // Only for this build: esbuild and tsc read files. Real path, as esbuild reports it.
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'shapeshift-view-')));
  const tidy = (p: Problem): Problem => {
    const message = p.message.replaceAll(dir + '/', '');
    if (/No matching export .* for import "default"/.test(message)) return { kind: 'no-default', plugin: name, file: FILE, message: `The view has no default export. Write \`export default function ${componentName(spec.name)}(props)\`.` };
    if (p.kind === 'syntax') {
      // The bundler names the file that imports the broken one: the wrapper.
      const at = /\((\d+):(\d+)\)$/.exec(message);
      return { kind: p.kind, plugin: name, file: FILE, message: message.replace(`${ENTRY}: `, `${FILE}: `), ...(at && { line: +at[1]!, col: +at[2]! + 1 }) };
    }
    // The wrapper isn't the author's: its only type error is that the component doesn't fit.
    if (p.file === ENTRY) return { kind: p.kind, plugin: name, file: FILE, message: `The default export must be a component that takes ViewProps. ${message}`, ...(p.code && { code: p.code }) };
    const out: Problem = { plugin: name, ...p, message };
    if (p.importer) out.importer = p.importer.replace(dir + '/', '');
    return out;
  };
  const build: ViewBuild = { ok: false, plugin: null, problems: [], screens: {}, nativeCalls: [], actionCalls: [], ms: { total: 0, compile: 0, types: 0, render: 0 } };
  const done = (): ViewBuild => ({ ...build, ok: !build.problems.length, ms: { ...build.ms, total: Date.now() - t0 } });
  try {
    writeFileSync(join(dir, FILE), /^\s*```\w*\n([\s\S]*?)\n?```\s*$/.exec(source)?.[1] ?? source);
    writeFileSync(join(dir, ENTRY), target.view.entry(name, './view'));
    writeFileSync(join(dir, 'view-props.d.ts'), viewTypes(spec)); // not view.d.ts: './view' would resolve to it
    try {
      const { files: _, ...plugin } = await compilePlugin(join(dir, ENTRY), target, { nativeManifest, alone: true });
      build.plugin = plugin;
    } catch (e) {
      const found = (e as { problems?: Problem[] }).problems;
      if (!found) throw e;
      build.problems = found.map(tidy);
    }
    build.ms.compile = Date.now() - t0;
    if (!build.plugin || !check) return done();

    const views = (spec.examples?.length ? spec.examples : [{}]).map((props) => ({ name, props, actions: Object.keys(spec.actions ?? {}) }));
    const [types, render] = await Promise.all([
      typecheck(dir, { env: target.view.env, paths: target.types().paths }, ['*.ts', '*.tsx']),
      target.testBundle().then((bundle) => testRender(bundle, { plugins: [{ name, code: build.plugin!.code }], views }, timeoutMs === undefined ? {} : { timeoutMs })),
    ]);
    build.problems = [...types.problems, ...render.problems].map(tidy);
    Object.assign(build, { screens: render.screens, nativeCalls: render.nativeCalls, actionCalls: render.actionCalls ?? [] });
    Object.assign(build.ms, { types: types.ms, render: render.ms });
    return done();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
