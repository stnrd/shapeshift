// Compiles the demo's plugins (demo/plugins) into src/demo/bundles.generated.ts, with the engine's
// compiler: the same code the host would send to the phone. Run it after changing a plugin here,
// the compiler or the plugin API:
//
//   pnpm demo:build          write the file
//   pnpm demo:build --check  fail when the file is out of date (run by __tests__/demo.test.ts)
//
// The sources are the food scanner, app library, Snake and fireworks an agent wrote in a real
// session, as they were at its end. The earlier versions (the food scanner as the home screen
// before there was a library, and Snake before it turned rainbow) are what the agent had written
// at that point, made here from the one source.
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createEngine } from '../../../packages/engine/src/index.ts';
import { reactNative } from '../../../packages/target-react-native/src/index.ts';
import { NATIVE_MODULES } from '../../../packages/target-react-native/src/native.ts';

const here = dirname(fileURLToPath(import.meta.url));
const out = join(here, '../src/demo/bundles.generated.ts');
const source = (name) => readFileSync(join(here, 'plugins', name, 'index.tsx'), 'utf8');

/** Replace each `from` (which must be there exactly once) with its `to`. */
function edit(name, code, edits) {
  for (const [from, to] of edits) {
    if (code.split(from).length !== 2) throw new Error(`demo/build.mjs: expected exactly one ${JSON.stringify(from)} in the ${name} source`);
    code = code.replace(from, to);
  }
  return code;
}

// The food scanner before "Make a snake game. In a App Library approach": the home screen, with its
// own header, and not in a library.
const scannerHome = [
  [
    '    <View style={[styles.root, { paddingTop: insets.top + 16 }]}>\n',
    '    <View style={[styles.root, { paddingTop: insets.top + 12 }]}>\n' +
      '      <View style={styles.header}>\n' +
      '        <Text style={styles.title}>Label</Text>\n' +
      "        <Text style={styles.subtitle}>What's in the pack</Text>\n" +
      '      </View>\n',
  ],
  [
    '  root: { flex: 1, backgroundColor: BG },\n',
    '  root: { flex: 1, backgroundColor: BG },\n' +
      "  header: { paddingHorizontal: 20, paddingBottom: 14, flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between' },\n" +
      "  title: { fontSize: 34, fontWeight: '900', color: INK, letterSpacing: -1.2 },\n" +
      '  subtitle: { fontFamily: MONO, fontSize: 11, color: MUTED, letterSpacing: 0.5 },\n',
  ],
  [
    "    ctx.ui.screen('food-scanner', Home, { title: 'Food scanner', background: BG })\n" +
      "    const apps = ctx.ui.store<Record<string, LibraryApp>>('library.apps', {})\n" +
      '    // Put this app in the library. Updates replace the entry; it is never removed, so swapping\n' +
      "    // in a new version can't make the app disappear.\n" +
      "    const entry: LibraryApp = { title: 'Food scanner', screen: 'food-scanner', category: 'Food & Drink', Icon: AppIcon }\n" +
      "    apps.set((a) => ({ ...a, 'food-scanner': entry }))\n",
    "    ctx.ui.screen('home', Home, { background: BG })\n",
  ],
];
// Snake before "Make the snake rainbow and faster every 5 points": green, and a little faster
// with every point.
const snakeClassic = [
  ['  return Math.max(55, 180 - (level(score) - 1) * 18)', '  return Math.max(65, 170 - score * 5)'],
  ['>LV {level(g.score)}  ·  BEST {', '>BEST {'],
  [
    '                backgroundColor: `hsl(${(i * 24 + g.ticks * 8) % 360}, 90%, ${i === 0 ? 45 : 52}%)`,\n' +
      '                borderWidth: i === 0 ? 2 : 0,\n' +
      '                borderColor: DARK,\n',
    '                backgroundColor: i === 0 ? DARK : MID,\n',
  ],
];

const variants = {
  scannerHome: ['food-scanner', edit('food-scanner', source('food-scanner'), scannerHome)],
  scanner: ['food-scanner', source('food-scanner')],
  library: ['library', source('library')],
  snake: ['snake', edit('snake', source('snake'), snakeClassic)],
  snakeRainbow: ['snake', source('snake')],
  fireworks: ['fireworks', source('fireworks')],
};

// esbuild names each file in the bundle by its path from where the script was started. Each
// version is compiled in its own directory, so that line is rewritten to plugins/<name>/index.tsx:
// the same bytes, and so the same hash, on every machine. The directory is resolved first: on
// macOS the temp folder is behind a symlink, and through it esbuild names the module after its
// folder (library_exports) where it names it index_exports everywhere else.
const engine = createEngine({ target: reactNative });
const bundles = {};
for (const [key, [name, code]] of Object.entries(variants)) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'shapeshift-demo-')));
  try {
    const entry = join(dir, 'plugins', name, 'index.tsx');
    mkdirSync(dirname(entry), { recursive: true });
    writeFileSync(entry, code);
    const compiled = await engine.compile(entry, { nativeManifest: NATIVE_MODULES });
    const label = /^\/\/ .*plugins\/[^/\n]+\/index\.tsx$/gm;
    if (compiled.code.match(label)?.length !== 1) throw new Error(`demo/build.mjs: expected one "// <path>" line in the compiled ${key}`);
    const js = compiled.code.replace(label, `// plugins/${name}/index.tsx`);
    bundles[key] = { hash: createHash('sha256').update(js).digest('hex').slice(0, 16), code: js };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const file =
  '// Generated by demo/build.mjs (pnpm demo:build) from demo/plugins. Do not edit.\n' +
  '// The demo\'s plugins, compiled as the host compiles them: what its "computer" sends to the phone.\n' +
  'export const BUNDLES = {\n' +
  Object.entries(bundles)
    .map(([key, b]) => `  ${key}: { hash: '${b.hash}', code: ${JSON.stringify(b.code)} },\n`)
    .join('') +
  '} as const;\n';

if (process.argv.includes('--check')) {
  let current = '';
  try {
    current = readFileSync(out, 'utf8');
  } catch {}
  if (current !== file) {
    console.error('src/demo/bundles.generated.ts is out of date: run pnpm demo:build in apps/studio.');
    process.exit(1);
  }
} else {
  writeFileSync(out, file);
  for (const [key, b] of Object.entries(bundles)) console.log(`${key.padEnd(15)} ${b.hash}  ${(b.code.length / 1024).toFixed(1)} KB`);
}
