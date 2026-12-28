// buildCard(): one component as text, e.g. written by the model in a chat, to checked code for a
// surface. The card is a plain `export default function Card(props)`; the target wraps it.
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { compilePlugin, type CompiledPlugin, type NativeManifest } from './compiler.ts';
import type { Problem, TestRender } from './problem.ts';
import { cardTypes, checkSurface, type Surface } from './surface.ts';
import type { Target } from './target.ts';
import { testRender } from './test-render.ts';
import { typecheck } from './typecheck.ts';

export interface CardOptions {
  /** What this card is called where it's loaded. A card with the same name replaces it. */
  name: string;
  /** The TSX. A Markdown code fence around it is taken off. */
  source: string;
  surface: Surface;
  /** The native modules the card may import: name -> version. Default: none. */
  nativeManifest?: NativeManifest;
  /** Also type check and test render. Default: on. */
  check?: boolean;
  /** How long the test render may take. */
  timeoutMs?: number;
}

export interface CardBuild {
  /** Nothing was found wrong. */
  ok: boolean;
  /** The code to load, or null when it doesn't compile. A card that compiles can still have `problems`. */
  card: Omit<CompiledPlugin, 'files'> | null;
  /** Lines and columns are those of the source. */
  problems: Problem[];
  /** 'example 1' -> visible text, after the first render and after the interactions. */
  screens: Record<string, string>;
  nativeCalls: string[];
  /** What the card did when everything in it was pressed. */
  actionCalls: NonNullable<TestRender['actionCalls']>;
  ms: { total: number; compile: number; types: number; render: number };
}

const FILE = 'card.tsx';
const ENTRY = 'index.tsx';

export async function buildCard(target: Target, { name, source, surface, nativeManifest = {}, check = true, timeoutMs }: CardOptions): Promise<CardBuild> {
  if (!target.card) throw new Error(`The target "${target.id}" can't make cards`);
  checkSurface(surface);
  const t0 = Date.now();
  // Only for this build: esbuild and tsc read files. Real path, as esbuild reports it.
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'shapeshift-card-')));
  const tidy = (p: Problem): Problem => {
    const message = p.message.replaceAll(dir + '/', '');
    if (/No matching export .* for import "default"/.test(message)) return { kind: 'no-default', plugin: name, file: FILE, message: 'The card has no default export. Write `export default function Card(props)`.' };
    if (p.kind === 'syntax') {
      // The bundler names the file that imports the broken one: the wrapper.
      const at = /\((\d+):(\d+)\)$/.exec(message);
      return { kind: p.kind, plugin: name, file: FILE, message: message.replace(`${ENTRY}: `, `${FILE}: `), ...(at && { line: +at[1]!, col: +at[2]! + 1 }) };
    }
    // The wrapper isn't the author's: its only type error is that the component doesn't fit.
    if (p.file === ENTRY) return { kind: p.kind, plugin: name, file: FILE, message: `The default export must be a component that takes CardProps. ${message}`, ...(p.code && { code: p.code }) };
    const out: Problem = { plugin: name, ...p, message };
    if (p.importer) out.importer = p.importer.replace(dir + '/', '');
    return out;
  };
  const build: CardBuild = { ok: false, card: null, problems: [], screens: {}, nativeCalls: [], actionCalls: [], ms: { total: 0, compile: 0, types: 0, render: 0 } };
  const done = (): CardBuild => ({ ...build, ok: !build.problems.length, ms: { ...build.ms, total: Date.now() - t0 } });
  try {
    writeFileSync(join(dir, FILE), /^\s*```\w*\n([\s\S]*?)\n?```\s*$/.exec(source)?.[1] ?? source);
    writeFileSync(join(dir, ENTRY), target.card.entry(name, './card'));
    writeFileSync(join(dir, 'surface.d.ts'), cardTypes(surface));
    try {
      const { files: _, ...card } = await compilePlugin(join(dir, ENTRY), target, { nativeManifest, alone: true });
      build.card = card;
    } catch (e) {
      const found = (e as { problems?: Problem[] }).problems;
      if (!found) throw e;
      build.problems = found.map(tidy);
    }
    build.ms.compile = Date.now() - t0;
    if (!build.card || !check) return done();

    const cards = (surface.examples?.length ? surface.examples : [{}]).map((props) => ({ name, props, actions: Object.keys(surface.actions ?? {}) }));
    const [types, render] = await Promise.all([
      typecheck(dir, { env: target.card.env, paths: target.types().paths }, ['*.ts', '*.tsx']),
      target.testBundle().then((bundle) => testRender(bundle, { plugins: [{ name, code: build.card!.code }], cards }, timeoutMs === undefined ? {} : { timeoutMs })),
    ]);
    build.problems = [...types.problems, ...render.problems].map(tidy);
    Object.assign(build, { screens: render.screens, nativeCalls: render.nativeCalls, actionCalls: render.actionCalls ?? [] });
    Object.assign(build.ms, { types: types.ms, render: render.ms });
    return done();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
