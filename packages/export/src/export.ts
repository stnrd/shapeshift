// `shapeshift export`, level 0 (docs/export.md §3, §5): a Studio project at one checkpoint becomes
// a normal React Native project, in a new git repo the user owns.
//
//   1. the plugin set: the lock at the checkpoint, each plugin from the source it was compiled
//      from (plugins.sources.json), not from HEAD (§4.1)
//   2. the Studio app (apps/studio), without its Studio-only files and packages, with every
//      X.export.tsx in place of X.tsx (§4.3)
//   3. the runtime core, the static plugin list, and only the native modules the plugins use,
//      with their permissions (§4.4, §4.5)
//   4. a check that no Studio code came along (B-3), then `git init` and one commit
//
// Node only: it reads git and writes files. The compiler is the host's, so the caller passes it in.
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { nativeFiles, selectPackages, filterDependencies, type AppIdentity } from './native-files.ts';

export interface ExportOptions {
  /** The project folder (a git repo with plugins.lock.json). */
  project: string;
  /** The commit to export. Default: HEAD, whose lock is what the phone runs. */
  checkpoint?: string;
  /** Where the exported project goes: a new or empty folder. */
  out: string;
  app: AppIdentity;
  /** The Shapeshift repo: apps/studio, packages/runtime and packages/protocol are copied from it. */
  repo: string;
  /** The imports of the plugin at `entry` (the host's compiler; only native and bundled are used). */
  imports(entry: string): Promise<{ native: string[]; bundled: string[] }>;
}

export interface ExportedPlugin {
  name: string;
  /** The compiled hash in the lock: the version the phone runs. */
  hash: string;
  /** The git tree its source came from. */
  tree: string;
}

export interface ExportResult {
  out: string;
  /** The project commit that was exported. */
  checkpoint: string;
  /** The commit in the exported repo. */
  commit: string;
  plugins: ExportedPlugin[];
  /** The native packages the exported app keeps. */
  native: string[];
  /** Pure-JS npm packages the plugins bundle. */
  bundled: string[];
  /** Things the user should know: shown, not fatal. */
  warnings: string[];
}

const STUDIO = 'apps/studio';
/** The runtime files an exported app needs: the core, its data store and the plugin API. */
const RUNTIME_FILES = ['core.ts', 'data.ts', 'plugin-api.ts'];
const IOS_TARGET = 'ShapeshiftStudio';
const ENTRIES = ['index.tsx', 'index.ts', 'index.jsx', 'index.js'];

/** Text that must not be in an exported app: the loader, the device link and pairing (B-3). */
export const STUDIO_MARKERS: readonly RegExp[] = [
  /new Function\(/,
  /shapeshift:\/\//,
  /@noble\/hashes/,
  /createDeviceClient|createLoader|createRuntime\b/,
  /shapeshift-device/,
];

const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
const gitCommit = (cwd: string, ...args: string[]) => git(cwd, '-c', 'user.name=Shapeshift', '-c', 'user.email=shapeshift@localhost', ...args);

export async function exportProject(o: ExportOptions): Promise<ExportResult> {
  const project = resolve(o.project);
  const repo = resolve(o.repo);
  const out = resolve(o.out);
  const warnings: string[] = [];
  if (existsSync(out) && readdirSync(out).length) throw new Error(`${out} is not empty; export into a new folder`);
  if (!o.app.bundleId) throw new Error('the app needs a bundle id (--bundle-id); it can’t change after the first store upload');

  // 1. The plugin set at the checkpoint.
  const checkpoint = git(project, 'rev-parse', '--verify', `${o.checkpoint ?? 'HEAD'}^{commit}`).trim();
  const lock = JSON.parse(git(project, 'show', `${checkpoint}:plugins.lock.json`)) as Record<string, string>;
  let sources: Record<string, string> = {};
  try {
    sources = JSON.parse(git(project, 'show', `${checkpoint}:plugins.sources.json`)) as Record<string, string>;
  } catch {
    // A project from before plugins.sources.json.
  }
  if (!Object.keys(lock).length) throw new Error('the app has no plugins yet at this checkpoint');

  const plugins: ExportedPlugin[] = [];
  const native = new Set<string>();
  const bundled = new Set<string>();
  mkdirSync(out, { recursive: true });
  // Compiled inside the project, so the plugins' npm packages resolve from its node_modules.
  mkdirSync(join(project, '.shapeshift'), { recursive: true });
  const scratch = mkdtempSync(join(project, '.shapeshift', 'export-'));
  try {
    for (const [name, hash] of Object.entries(lock)) {
      let tree = sources[name];
      if (!tree) {
        tree = git(project, 'rev-parse', `${checkpoint}:plugins/${name}`).trim();
        warnings.push(`${name}: no recorded source (the project is older than plugins.sources.json), so it was taken from the checkpoint itself, which can be newer than what the phone runs`);
      }
      writeTree(project, tree, join(out, 'plugins', name));
      writeTree(project, tree, join(scratch, 'plugins', name));
      const entry = ENTRIES.map((f) => join(scratch, 'plugins', name, f)).find(existsSync);
      if (!entry) throw new Error(`plugins/${name} has no index.tsx`);
      const imports = await o.imports(entry);
      for (const m of imports.native) native.add(m);
      for (const m of imports.bundled) bundled.add(m);
      plugins.push({ name, hash, tree });
    }
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }

  // 2. The Studio app, without the Studio.
  const studioDir = join(repo, STUDIO);
  const studioPkg = JSON.parse(readFileSync(join(studioDir, 'package.json'), 'utf8')) as PackageJson;
  const studioOnly = studioPkg.shapeshift?.studioOnly ?? { files: [], packages: [] };
  const isStudioOnly = (f: string) => studioOnly.files.some((s) => f === s || f.startsWith(s + '/'));
  for (const f of git(repo, 'ls-files', '-z', STUDIO).split('\0').filter(Boolean)) {
    const rel = relative(STUDIO, f);
    if (isStudioOnly(rel) || !existsSync(join(repo, f))) continue;
    copy(join(repo, f), join(out, rel));
  }
  for (const f of walk(join(out, 'src'))) {
    const m = /^(.*)\.export(\.[jt]sx?)$/.exec(f);
    if (m) renameSync(f, m[1]! + m[2]!);
  }

  // 3. Only the native modules the plugins use, the runtime core and the plugin list.
  const keep = selectPackages('export', [...native]);
  const has = (pkg: string) => keep.includes(pkg);
  if (!has('react-native-webview')) rmSync(join(out, 'src', 'platform', 'webview.tsx'));
  writeRuntime(repo, out);
  writeFileSync(join(out, 'src', 'exported-plugins.ts'), pluginList(plugins, has('react-native-gesture-handler')));
  writeFileSync(join(out, 'metro.config.js'), metroConfig(has('react-native-webview')));
  if (!has('react-native-worklets')) {
    const babel = join(out, 'babel.config.js');
    writeFileSync(babel, replaceOnce(readFileSync(babel, 'utf8'), /\n\s*\/\/ Reanimated 4: must be the last plugin\.\n\s*'react-native-worklets\/plugin',/, '', 'the worklets plugin in babel.config.js'));
  }
  writePackageJson({ repo, project, out, studioPkg, studioOnly: studioOnly.packages, keep, bundled: [...bundled].sort(), app: o.app });
  writeFileSync(join(out, 'jest.config.js'), JEST_CONFIG);
  writeFileSync(join(out, 'tsconfig.json'), TSCONFIG);
  writeFileSync(join(out, '.npmrc'), '# React Native expects a flat node_modules.\nnode-linker=hoisted\n');
  writeFileSync(join(out, '.gitignore'), GITIGNORE);
  writeFileSync(join(out, 'README.md'), readme(o.app, checkpoint));
  applyNative(out, o.app, [...native], warnings);
  warnings.push('the app icon is still the Shapeshift Studio icon: replace ios/ShapeshiftStudio/Images.xcassets/AppIcon.appiconset and android/app/src/main/res/mipmap-*');
  writeFileSync(
    join(out, 'shapeshift-export.json'),
    JSON.stringify({ checkpoint, plugins: Object.fromEntries(plugins.map((p) => [p.name, { hash: p.hash, tree: p.tree }])), native: keep, bundled: [...bundled].sort() }, null, 2) + '\n',
  );

  // 4. Nothing of the Studio may come along (B-3), then commit.
  const found = findStudioCode(out);
  if (found.length) throw new Error(`the export contains Studio code, so it was not committed:\n${found.map((f) => `  ${f}`).join('\n')}`);
  git(out, 'init', '-q', '-b', 'main');
  git(out, 'add', '-A');
  gitCommit(out, 'commit', '-q', '-m', `Export of ${o.app.name} at ${checkpoint.slice(0, 8)}`);
  const commit = git(out, 'rev-parse', 'HEAD').trim();
  return { out, checkpoint, commit, plugins, native: keep, bundled: [...bundled].sort(), warnings };
}

interface PackageJson {
  name?: string;
  version?: string;
  scripts?: Record<string, string>;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  shapeshift?: { studioOnly?: { files: string[]; packages: string[] } };
  [key: string]: unknown;
}

/** The files of git tree `tree` in `repo`, written under `dir`. */
function writeTree(repo: string, tree: string, dir: string) {
  for (const line of git(repo, 'ls-tree', '-r', '-z', tree).split('\0').filter(Boolean)) {
    const [meta = '', path = ''] = line.split('\t');
    const [mode, type, sha] = meta.split(' ');
    if (type !== 'blob' || mode === '120000') throw new Error(`${path} in a plugin is a ${mode === '120000' ? 'symbolic link' : type}; only files can be exported`);
    const file = join(dir, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, execFileSync('git', ['cat-file', 'blob', sha!], { cwd: repo, maxBuffer: 256 * 1024 * 1024 }));
  }
}

function copy(from: string, to: string) {
  mkdirSync(dirname(to), { recursive: true });
  cpSync(from, to);
}

function walk(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

function replaceOnce(text: string, pattern: RegExp, replacement: string, what: string) {
  if (!pattern.test(text)) throw new Error(`export: can't find ${what}; the Studio changed, update packages/export/src/export.ts`);
  return text.replace(pattern, replacement);
}

/**
 * The runtime core as a local package (runtime/), so the app needs no Shapeshift package from npm.
 * Its one import from @shapeshift/protocol, the LoaderEvent type, comes along as events.ts.
 */
function writeRuntime(repo: string, out: string) {
  const dir = join(out, 'runtime');
  mkdirSync(dir, { recursive: true });
  for (const f of RUNTIME_FILES) {
    const src = readFileSync(join(repo, 'packages', 'runtime', 'src', f), 'utf8');
    writeFileSync(join(dir, f), src.replaceAll("from '@shapeshift/protocol'", "from './events'"));
  }
  const protocol = readFileSync(join(repo, 'packages', 'protocol', 'src', 'index.ts'), 'utf8');
  const event = /\/\*\*[^]*?\*\/\s*export interface LoaderEvent \{[^}]*\}|export interface LoaderEvent \{[^}]*\}/.exec(protocol);
  if (!event) throw new Error("export: can't find LoaderEvent in packages/protocol; update packages/export/src/export.ts");
  writeFileSync(join(dir, 'events.ts'), `// What the runtime core reports (from @shapeshift/protocol). An exported app has no host to\n// send these to.\n${event[0]}\n`);
  writeFileSync(
    join(dir, 'package.json'),
    JSON.stringify(
      {
        name: '@shapeshift/runtime',
        private: true,
        description: 'The Shapeshift plugin runtime core: slots, navigation and app data for the plugins in plugins/.',
        exports: { '.': './plugin-api.ts', './core': './core.ts', './plugin-api': './plugin-api.ts' },
      },
      null,
      2,
    ) + '\n',
  );
}

function pluginList(plugins: ExportedPlugin[], gestures: boolean) {
  const ids = plugins.map((p, i) => ({ ...p, id: `plugin${i}` }));
  return [
    '// The app’s plugins, started in this order (the order of the Studio’s plugin lock).',
    "// Generated by shapeshift export from each plugin's own source; see shapeshift-export.json.",
    "import type { Context } from 'cordis';",
    gestures ? "import { GestureHandlerRootView } from 'react-native-gesture-handler';" : "import { View } from 'react-native';",
    ...ids.map((p) => `import ${p.id} from '../plugins/${p.name}';`),
    '',
    'export interface ExportedPlugin {',
    '  name: string;',
    '  inject?: string[];',
    '  apply(ctx: Context): void | Promise<void>;',
    '}',
    '',
    `export const plugins: ExportedPlugin[] = [${ids.map((p) => p.id).join(', ')}];`,
    '',
    gestures ? '/** The app’s root view: a plugin uses react-native-gesture-handler. */' : '/** The app’s root view (no plugin uses react-native-gesture-handler). */',
    `export const Root = ${gestures ? 'GestureHandlerRootView' : 'View'};`,
    '',
  ].join('\n');
}

function metroConfig(webview: boolean) {
  return `const { getDefaultConfig, mergeConfig } = require('@react-native/metro-config');
${
  webview
    ? `const path = require('path');

// Plugins get a web view with the page's access to the device locked down, as in Shapeshift
// Studio (src/platform/webview.tsx).
const WEBVIEW = path.join(__dirname, 'src', 'platform', 'webview.tsx');

/** @type {import('@react-native/metro-config').MetroConfig} */
const config = {
  resolver: {
    resolveRequest: (context, moduleName, platform) =>
      context.resolveRequest(context, moduleName === 'react-native-webview' && context.originModulePath !== WEBVIEW ? WEBVIEW : moduleName, platform),
  },
};
`
    : `
/** @type {import('@react-native/metro-config').MetroConfig} */
const config = {};
`
}
module.exports = mergeConfig(getDefaultConfig(__dirname), config);
`;
}

/** The version npm installed in `dir`'s node_modules (or above it), if any. */
function installedVersion(dir: string, name: string): string | undefined {
  for (let d = dir; ; d = dirname(d)) {
    const p = join(d, 'node_modules', name, 'package.json');
    if (existsSync(p)) return (JSON.parse(readFileSync(p, 'utf8')) as { version: string }).version;
    if (dirname(d) === d) return undefined;
  }
}

function writePackageJson(o: { repo: string; project: string; out: string; studioPkg: PackageJson; studioOnly: string[]; keep: string[]; bundled: string[]; app: AppIdentity }) {
  const studioDir = join(o.repo, STUDIO);
  // The versions the Studio runs, so the app behaves the same.
  const pin = (deps: Record<string, string> = {}) =>
    Object.fromEntries(
      Object.entries(deps)
        .filter(([name]) => !o.studioOnly.includes(name))
        .map(([name, spec]) => [name, name === '@shapeshift/runtime' ? 'file:./runtime' : (installedVersion(studioDir, name) ?? spec)]),
    );
  const dependencies = filterDependencies(pin(o.studioPkg.dependencies), o.keep);
  for (const name of o.bundled) {
    const version = installedVersion(o.project, name);
    if (!version) throw new Error(`a plugin bundles "${name}", but it isn't installed in the project`);
    dependencies[name] = version;
  }
  const root = JSON.parse(readFileSync(join(o.repo, 'package.json'), 'utf8')) as PackageJson;
  const patches = workspacePatches(o.repo).filter((p) => p.name in dependencies && dependencies[p.name] === p.version);
  for (const p of patches) copy(join(o.repo, p.file), join(o.out, p.file));
  const pkg: PackageJson = {
    name: o.app.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'app',
    version: o.app.version,
    private: true,
    scripts: { android: 'react-native run-android', ios: 'react-native run-ios', start: 'react-native start', test: 'jest', typecheck: 'tsc --noEmit', lint: 'eslint .' },
    dependencies: sorted(dependencies),
    devDependencies: sorted(pin(o.studioPkg.devDependencies)),
    engines: o.studioPkg.engines,
    packageManager: root.packageManager,
    ...(patches.length ? { pnpm: { patchedDependencies: Object.fromEntries(patches.map((p) => [`${p.name}@${p.version}`, p.file])) } } : {}),
  };
  writeFileSync(join(o.out, 'package.json'), JSON.stringify(pkg, null, 2) + '\n');
}

const sorted = (o: Record<string, string>) => Object.fromEntries(Object.entries(o).sort(([a], [b]) => (a < b ? -1 : 1)));

/** pnpm-workspace.yaml's patchedDependencies: `name@version: patches/file.patch`. */
function workspacePatches(repo: string) {
  const file = join(repo, 'pnpm-workspace.yaml');
  if (!existsSync(file)) return [];
  const yaml = readFileSync(file, 'utf8');
  const block = /^patchedDependencies:\n((?:[ \t]+.*\n?)*)/m.exec(yaml)?.[1] ?? '';
  return [...block.matchAll(/^\s+['"]?((?:@[^/\s]+\/)?[^@\s]+)@([^:'"\s]+)['"]?:\s*(\S+)\s*$/gm)].map((m) => ({ name: m[1]!, version: m[2]!, file: m[3]! }));
}

/**
 * Puts the app's identity and the used modules' permissions into the copied native projects.
 *
 * The Studio project builds two targets from files generated per target (native-files.ts, §4.5):
 * Debug and Release are the Studio (ShapeshiftStudio.studio.xcconfig, the studio flavor), the
 * Export configuration and the export flavor are the export variant. The exported app builds one
 * target, its own: the Studio's generated files go, the app's take their place, Debug and Release
 * use them, and the Export configuration goes. build.gradle makes no flavors for one target.
 */
function applyNative(out: string, app: AppIdentity, used: string[], warnings: string[]) {
  const { files } = nativeFiles({ app, target: 'export', used, iosTarget: IOS_TARGET });
  const get = (path: string) => {
    const f = files[path];
    if (f === undefined) throw new Error(`export: the generator made no ${path}`);
    return f;
  };
  const edit = (path: string, fn: (text: string) => string) => writeFileSync(join(out, path), fn(readFileSync(join(out, path), 'utf8')));

  // Both targets' generated files go; the app's own are written below.
  const generated = (f: string) => /(^|\/)(Info|InfoPlist)\.(studio|export)\.(plist|strings)$|\.(studio|export)\.xcconfig$|^ios\/Podfile\.properties\.\w+\.json$|^android\/app\/shapeshift\.\w+\.properties$/.test(f);
  for (const f of walk(join(out, 'ios')).map((p) => relative(out, p)).filter(generated)) rmSync(join(out, f));
  for (const f of walk(join(out, 'android', 'app')).map((p) => relative(out, p)).filter(generated)) rmSync(join(out, f));
  for (const t of ['studio', 'export']) rmSync(join(out, 'android', 'app', 'src', t), { recursive: true, force: true });

  // iOS: the generated xcconfig, Info.plist and Podfile.properties, as they are.
  for (const [path, content] of Object.entries(files)) {
    if (!path.startsWith('ios/')) continue;
    mkdirSync(dirname(join(out, path)), { recursive: true });
    writeFileSync(join(out, path), content);
  }
  if (Object.keys(files).some((f) => f.endsWith('InfoPlist.export.strings'))) {
    warnings.push('translated usage strings are not in the Xcode project yet; the app shows the development language’s text');
  }
  edit(`ios/${IOS_TARGET}.xcodeproj/project.pbxproj`, (t) => {
    // The Export configuration, on the project and the target, and the files only it uses.
    const ids = [...t.matchAll(/^\t\t(\w{24}) \/\* Export \*\/ = \{\n[^]*?^\t\t\};\n/gm)].map((m) => m[1]!);
    if (ids.length !== 2) throw new Error(`export: expected an Export configuration on the Xcode project and its target, found ${ids.length}; the Studio changed, update packages/export/src/export.ts`);
    t = t.replace(/^\t\t\w{24} \/\* Export \*\/ = \{\n[^]*?^\t\t\};\n/gm, '');
    for (const id of ids) t = t.replace(new RegExp(`^\\t+${id} /\\* Export \\*/,\\n`, 'gm'), '');
    t = t.replace(new RegExp(`^.*(${IOS_TARGET}\\.export\\.xcconfig|Pods-${IOS_TARGET}\\.export\\.xcconfig|Info\\.export\\.plist).*\\n`, 'gm'), '');
    // Debug and Release: the app's settings instead of the Studio's.
    t = replaceOnce(t, new RegExp(`${IOS_TARGET}\\.studio\\.xcconfig`, 'g'), `${IOS_TARGET}.export.xcconfig`, 'the Studio xcconfig in the Xcode project');
    t = replaceOnce(t, /Info\.studio\.plist/g, 'Info.export.plist', 'Info.studio.plist in the Xcode project');
    // A team set on the target wins over the xcconfig: the app's team, if any, is in the xcconfig.
    return t.replace(/^\s*DEVELOPMENT_TEAM = [^;]+;\n/gm, '');
  });
  edit('ios/Podfile', (t) => replaceOnce(t, /\n# Export builds the export variant[^\n]*\nproject [^\n]*'Export' => :release\n/, '\n', 'the Export configuration in the Podfile'));

  // Android: one target, so no flavors; its manifest and name go into src/main.
  writeFileSync(join(out, 'android/app/shapeshift.export.properties'), get('android/app/shapeshift.export.properties'));
  const manifest = get('android/app/src/export/AndroidManifest.xml');
  const permissions = [...manifest.matchAll(/^\s*<uses-permission [^>]*\/>$/gm)].map((m) => m[0].trim());
  edit('android/app/src/main/AndroidManifest.xml', (t) => {
    t = replaceOnce(t, /(\s*<uses-permission [^>]*\/>)+/, '\n\n    ' + ['<uses-permission android:name="android.permission.INTERNET" />', ...permissions].join('\n    '), 'the permissions in AndroidManifest.xml');
    if (permissions.some((p) => p.includes('tools:')) && !t.includes('xmlns:tools')) t = t.replace('<manifest ', '<manifest xmlns:tools="http://schemas.android.com/tools" ');
    return t;
  });
  writeFileSync(join(out, 'android/app/src/main/res/values/strings.xml'), get('android/app/src/export/res/values/strings.xml'));
  edit('app.json', (t) => JSON.stringify({ ...(JSON.parse(t) as object), displayName: app.name }, null, 2) + '\n');

  // The Studio is in a pnpm workspace, with node_modules two folders further up than in the export.
  for (const f of ['android/settings.gradle', 'android/app/build.gradle', `ios/${IOS_TARGET}.xcodeproj/project.pbxproj`]) {
    edit(f, (t) => replaceOnce(t, /\.\.\/\.\.\/node_modules\//g, 'node_modules/', `the node_modules paths in ${f}`));
  }
}

/** Files (relative to `dir`) containing Studio code. */
export function findStudioCode(dir: string): string[] {
  const found: string[] = [];
  const skip = new Set(['node_modules', '.git', 'Pods', 'build']);
  const visit = (d: string) => {
    for (const f of readdirSync(d)) {
      if (skip.has(f)) continue;
      const p = join(d, f);
      if (statSync(p).isDirectory()) visit(p);
      else if (/\.(m?[jt]sx?|json|plist|xml|gradle|swift|kt|rb)$|^Podfile$/.test(f)) {
        const text = readFileSync(p, 'utf8');
        const marker = STUDIO_MARKERS.find((m) => m.test(text));
        if (marker) found.push(`${relative(dir, p)} (${marker.source})`);
      }
    }
  };
  visit(dir);
  return found;
}

function readme(app: AppIdentity, checkpoint: string) {
  return `# ${app.name}

A React Native app, exported from Shapeshift Studio (checkpoint \`${checkpoint.slice(0, 8)}\`).
It's yours: a normal React Native project, without the Studio's chat, pairing or live updates.

## Layout

\`\`\`
plugins/<name>/     the app's code, one folder per plugin, as the Studio's agent wrote it
src/                the app's shell: starts the plugins (exported-plugins.ts) and shows their screens
runtime/            the plugin runtime: slots, navigation and app data (useData)
ios/, android/      the native projects: ${app.bundleId}
\`\`\`

\`shapeshift-export.json\` records which version of each plugin was exported.

## Run it

You need [Node.js](https://nodejs.org) 22.11 or newer and [pnpm](https://pnpm.io), and the React
Native tools for your platform: Xcode and CocoaPods for iOS, the Android SDK for Android.

\`\`\`sh
pnpm install
cd ios && pod install && cd ..
pnpm start      # Metro
pnpm ios        # or: pnpm android
\`\`\`

## Before a store release

- Replace the app icon (it is still the Shapeshift Studio icon).
- iOS: pick your team in Xcode (Signing & Capabilities). The bundle id can't change after the
  first upload to App Store Connect.
- Android: make an upload keystore; release builds are signed with the debug key until then.
`;
}

// The plugins were type checked by the Studio's host with strict null checks and implicit any
// allowed (packages/host/src/precheck/typecheck.ts): the same settings here.
const TSCONFIG = `{
  "extends": "@react-native/typescript-config",
  "compilerOptions": {
    "noImplicitAny": false
  },
  "include": ["**/*.ts", "**/*.tsx"],
  "exclude": ["**/node_modules", "**/Pods"]
}
`;

const JEST_CONFIG = `module.exports = {
  preset: '@react-native/jest-preset',
  // Cordis (with cosmokit) ships ES modules.
  transformIgnorePatterns: ['node_modules/(?!((jest-)?react-native|@react-native(-community)?|cordis|cosmokit)/)'],
  passWithNoTests: true,
};
`;

const GITIGNORE = `node_modules/
.DS_Store
*.tsbuildinfo

# iOS
ios/Pods/
ios/build/
xcuserdata/
*.xcworkspace/xcuserdata/
ios/.xcode.env.local

# Android
android/.gradle/
android/build/
android/app/build/
android/local.properties
*.keystore
!debug.keystore
`;
