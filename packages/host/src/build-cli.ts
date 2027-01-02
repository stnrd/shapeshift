// shapeshift build: one component as text -> the code an app runs, checked against its view spec.
// The engine's second user: no project, no git, no agent, no phone. To try a view on its own, and
// for an app that embeds views (docs/native-apps.md §8-10).
import { readFileSync, writeFileSync } from 'node:fs';
import { basename, extname, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { createEngine, type Problem, type ViewSpec } from '@shapeshift/engine';
import { reactNative } from '@shapeshift/target-react-native';

const HELP = `Usage: shapeshift build <file.tsx> [options]

  Compiles one component on its own and checks it: a type check against the view's props, then a
  render of every example. The code goes to stdout, so it can be piped; problems go to stderr.

  --spec <file>    the view as JSON: name, description, size, props, actions, examples (a
                   ViewSpec). Without it the view takes no props and has no actions.
  --name <name>    the name an app asks for it by       default the spec's name, or the file's
  --out <file>     write the code here instead of stdout
  --no-check       compile only: no type check, no test render
  --timeout <ms>   how long the test render may take     default 5000
  --json           the whole result as JSON, on stdout

  The component runs in the Studio's shell today (the React Native target). An app that embeds
  views with its own components and actions needs its own target: docs/native-apps.md §9.
`;

/**
 * One problem as a compiler line: where, what kind, and what. The engine names the file it was
 * given `view.tsx`; here it is the file the person passed.
 */
function problemLine(p: Problem, file: string): string {
  const name = p.file === 'view.tsx' ? file : p.file;
  const at = name && p.line !== undefined ? `${name}:${p.line}${p.col === undefined ? '' : `:${p.col}`} ` : '';
  const code = p.code ? ` ${p.code}` : '';
  const slot = p.slot === undefined ? '' : ` (${p.slot}${p.during === undefined ? '' : `, ${p.during}`})`;
  return `${at}${p.kind}${code}: ${p.message}${slot}`;
}

export async function buildCommand(argv: string[]) {
  const { values: opt, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      spec: { type: 'string' },
      name: { type: 'string' },
      out: { type: 'string' },
      'no-check': { type: 'boolean', default: false },
      timeout: { type: 'string' },
      json: { type: 'boolean', default: false },
      help: { type: 'boolean', short: 'h', default: false },
    },
  });
  if (opt.help) return console.log(HELP);
  // Typed on the const, so TypeScript treats a call as never returning and narrows below.
  const fail: (message: string) => never = (message) => {
    console.error(`shapeshift build: ${message}`);
    process.exit(1);
  };

  const file = positionals[0];
  if (file === undefined) fail('name one file, e.g. shapeshift build view.tsx');
  if (positionals.length > 1) fail('one file at a time');

  const path = resolve(file);
  let source: string;
  try {
    source = readFileSync(path, 'utf8');
  } catch {
    return fail(`can not read ${file}`);
  }

  let spec: ViewSpec = { name: basename(path, extname(path)) };
  if (opt.spec !== undefined) {
    try {
      spec = JSON.parse(readFileSync(resolve(opt.spec), 'utf8')) as ViewSpec;
    } catch (e) {
      return fail(`can not read ${opt.spec}: ${(e as Error).message}`);
    }
  }
  const name = opt.name ?? spec.name ?? basename(path, extname(path));

  const engine = createEngine({ target: reactNative });
  let built;
  try {
    built = await engine.buildView({
      name,
      source,
      spec,
      check: !opt['no-check'],
      ...(opt.timeout === undefined ? {} : { timeoutMs: Number(opt.timeout) }),
    });
  } catch (e) {
    // A mistake in the spec itself, or the checks could not run: not the author's to fix here.
    return fail((e as Error).message);
  }

  if (opt.json) {
    console.log(JSON.stringify({ ok: built.ok, name, problems: built.problems, screens: built.screens, actionCalls: built.actionCalls, ms: built.ms }, null, 2));
  } else {
    for (const p of built.problems) console.error(problemLine(p, file));
  }
  if (!built.ok) {
    // The code is not written: it would not run.
    if (!opt.json) console.error(`${file}: ${built.problems.length} problem${built.problems.length === 1 ? '' : 's'}`);
    process.exitCode = 1;
    return;
  }

  const code = built.plugin?.code ?? '';
  if (opt.out !== undefined) {
    writeFileSync(resolve(opt.out), code);
    console.log(`wrote ${opt.out} (${code.length} bytes${built.screens && Object.keys(built.screens).length ? `, ${Object.keys(built.screens).length} example${Object.keys(built.screens).length === 1 ? '' : 's'} rendered` : ''})`);
  } else if (!opt.json) {
    process.stdout.write(code);
  }
}
