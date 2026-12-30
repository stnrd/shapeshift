// shapeshift export: a project at a checkpoint -> a React Native project in a
// new git repo, with the versions of the plugins the phone runs, no Studio code and only the
// native modules the plugins use. Installing and building it is too slow for a unit test; the
// result was bundled by hand for Android and iOS.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { exportProject, findStudioCode, type AppIdentity, type ExportResult } from '@shapeshift/export';
import { reactNative } from '@shapeshift/target-react-native';
import { NATIVE_MODULES } from '@shapeshift/target-react-native/native';
import { createEngine } from '@shapeshift/engine';
import { createHost } from '../src/host.ts';
import { makeProject, removeProjects } from './helpers.ts';

const REPO = resolve(__dirname, '..', '..', '..');
const APP: AppIdentity = { name: 'Lift Log', bundleId: 'com.example.liftlog', version: '2.1', build: 7 };
const nativeManifest = { ...NATIVE_MODULES };

const screen = (name: string, text: string, extra = '') => `import { Text } from 'react-native'
${extra}
import type { Context } from 'cordis'
export default { name: '${name}', inject: ['ui'], apply(ctx: Context) { ctx.ui.screen('${name === 'home' ? 'home' : name}', () => <Text>${text}</Text>) } }
`;
const camera = screen('photo', 'photo', "import { useCameraPermission } from 'react-native-vision-camera'\nexport const usesCamera = useCameraPermission");

const project = makeProject({ name: 'lift', fingerprint: { runtime: 'studio-0.1' }, nativeManifest });
const outs: string[] = [];
const newOut = () => {
  const d = join(mkdtempSync(join(tmpdir(), 'shapeshift-export-')), 'app');
  outs.push(d);
  return d;
};
const imports = async (entry: string) => {
  const compiled = await createEngine({ target: reactNative }).compile(entry, { nativeManifest });
  return { ...compiled.imports, files: compiled.files };
};
const run = (out = newOut(), app = APP, dir = project.dir) => exportProject({ project: dir, out, app, repo: REPO, imports });

let result: ExportResult;
let out: string;
const read = (p: string) => readFileSync(join(out, p), 'utf8');

beforeAll(async () => {
  const host = await createHost({ dir: project.dir });
  project.write('home', screen('home', 'version one'));
  project.write('photo', camera);
  // The Studio's own chrome lives in the project too, so the export has to leave it out.
  mkdirSync(join(project.dir, 'plugins', 'studio'), { recursive: true });
  writeFileSync(join(project.dir, 'plugins', 'studio', 'index.tsx'), CHROME);
  await host.checkpoint({ turn: 1, prompt: 'one' });
  // The pre-check holds version two back: the phone keeps version one.
  project.write('home', screen('home', 'version two'));
  await host.checkpoint({ turn: 2, prompt: 'two', hold: { home: ['broken'] } });
  await host.close();
  out = newOut();
  result = await run(out);
}, 120_000);
afterAll(() => {
  removeProjects();
  for (const d of outs) execFileSync('rm', ['-rf', resolve(d, '..')]);
});

// A chrome-shaped plugin: it draws the frame and mounts the app where it wants it.
const CHROME = `
import { View } from 'react-native'
import { AppView } from '@shapeshift/runtime'
import type { Context } from 'cordis'
function Chrome() {
  return View(null, AppView())
}
export default { name: 'studio', inject: ['ui', 'studio'], apply(ctx: Context) { ctx.ui.add('chrome', Chrome) } }
`;

describe('shapeshift export', () => {
  it('takes each plugin at the version the phone runs, not the newer source at HEAD', () => {
    expect(result.plugins.map((p) => p.name)).toEqual(['home', 'photo']);
    // The Studio's own plugin is not part of the app: an export has no ctx.studio and no chrome.
    expect(existsSync(join(out, 'plugins', 'studio'))).toBe(false);
    expect(read('src/exported-plugins.ts')).not.toContain('studio');
    expect(read('plugins/home/index.tsx')).toContain('version one');
    expect(read('src/exported-plugins.ts')).toMatch(/import \* as plugin0 from '..\/plugins\/home';\nimport \* as plugin1 from '..\/plugins\/photo';/);
    expect(JSON.parse(read('shapeshift-export.json')).plugins.home.hash).toBe(result.plugins[0]!.hash);
  });

  it('leaves the Studio out: its own files, packages and the runtime loader', () => {
    for (const f of ['src/state', 'src/demo', 'src/ui/sheet', 'src/platform/storage.ts', 'fastlane', 'store', '__tests__', 'tsconfig.export.json']) expect(existsSync(join(out, f)), f).toBe(false);
    expect(read('src/studio-shell.tsx')).toContain('createCore');
    expect(existsSync(join(out, 'src/studio-shell.export.tsx'))).toBe(false);
    expect(existsSync(join(out, 'runtime/loader.ts'))).toBe(false);
    expect(read('runtime/core.ts')).toContain("from './events'");
    expect(findStudioCode(out)).toEqual([]);
    const pkg = JSON.parse(read('package.json'));
    expect(pkg.dependencies['@shapeshift/runtime']).toBe('file:./runtime');
    for (const p of ['@noble/hashes', 'i18next', 'react-native-image-picker', 'react-native-webview', 'react-native-gesture-handler']) expect(pkg.dependencies[p], p).toBeUndefined();
  });

  it('keeps only the native modules the plugins use, with their permissions', () => {
    expect(result.native).toContain('react-native-vision-camera');
    expect(result.native).not.toContain('react-native-haptic-feedback');
    const pkg = JSON.parse(read('package.json'));
    expect(pkg.dependencies['react-native-vision-camera']).toBe('5.2.4');
    expect(read('ios/ShapeshiftStudio/Info.plist')).toContain('Lift Log uses the camera');
    expect(read('ios/ShapeshiftStudio/Info.plist')).not.toMatch(/NSLocalNetworkUsageDescription|CFBundleURLSchemes/);
    expect(read('android/app/src/main/AndroidManifest.xml')).toContain('android.permission.CAMERA');
    expect(read('babel.config.js')).not.toContain('worklets');
    expect(read('src/exported-plugins.ts')).toContain('export const Root = View;');
    expect(existsSync(join(out, 'src/platform/webview.tsx'))).toBe(false);
  });

  it("uses the app's identity, not the Studio's", () => {
    const pbxproj = read('ios/ShapeshiftStudio.xcodeproj/project.pbxproj');
    expect(pbxproj).toContain('PRODUCT_BUNDLE_IDENTIFIER = com.example.liftlog;');
    expect(pbxproj).toContain('MARKETING_VERSION = 2.1;');
    expect(pbxproj).toContain('CURRENT_PROJECT_VERSION = 7;');
    expect(pbxproj).not.toMatch(/DEVELOPMENT_TEAM|getshapeshift/);
    expect(read('android/app/build.gradle')).toMatch(/applicationId "com.example.liftlog"[^]*versionCode 7[^]*versionName "2.1"/);
    expect(read('android/app/src/main/res/values/strings.xml')).toContain('>Lift Log<');
    expect(JSON.parse(read('app.json')).displayName).toBe('Lift Log');
  });

  it('copies one type of the protocol, not the code before it', () => {
    const events = read('runtime/events.ts');
    expect(events).toContain('export interface LoaderEvent {');
    expect(events.split('\n').length).toBeLessThan(40);
    expect(events).not.toMatch(/pairToken|NATIVE_PACKAGES/);
  });

  it('finds node_modules in its own folder, not two folders up as in the Studio workspace', () => {
    expect(read('android/settings.gradle')).toContain('includeBuild("../node_modules/@react-native/gradle-plugin")');
    expect(read('android/app/build.gradle')).toContain('reactNativeDir = file("../../node_modules/react-native")');
    expect(read('ios/ShapeshiftStudio.xcodeproj/project.pbxproj')).toContain('REACT_NATIVE_PATH = "${PODS_ROOT}/../../node_modules/react-native";');
    // No path in the native projects climbs out of the export.
    const depth = { 'android/settings.gradle': 1, 'android/build.gradle': 1, 'android/app/build.gradle': 2, 'ios/Podfile': 1 };
    for (const [f, max] of Object.entries(depth)) {
      for (const [up] of read(f).matchAll(/(?:\.\.\/)+/g)) expect(up.length / 3, `${f}: ${up}`).toBeLessThanOrEqual(max);
    }
  });

  it('has no pairing link, and allows http only where React Native does', () => {
    const manifest = read('android/app/src/main/AndroidManifest.xml');
    expect(manifest).not.toContain('networkSecurityConfig');
    expect(manifest).not.toContain('android:scheme');
    expect(manifest.match(/<intent-filter>/g)).toHaveLength(1); // the launcher
    expect(manifest).toContain('android:usesCleartextTraffic="${usesCleartextTraffic}"');
    expect(existsSync(join(out, 'android/app/src/main/res/xml/network_security_config.xml'))).toBe(false);
  });

  it('is one commit in a new repo', () => {
    expect(execFileSync('git', ['log', '--format=%s'], { cwd: out, encoding: 'utf8' }).trim()).toBe(`Export of Lift Log at ${result.checkpoint.slice(0, 8)}`);
    expect(execFileSync('git', ['status', '--porcelain'], { cwd: out, encoding: 'utf8' })).toBe('');
  });

  it('needs a bundle id and an empty folder', async () => {
    await expect(run(newOut(), { ...APP, bundleId: '' })).rejects.toThrow(/bundle id/);
    const busy = newOut();
    mkdirSync(busy, { recursive: true });
    writeFileSync(join(busy, 'x'), '');
    await expect(run(busy)).rejects.toThrow(/not empty/);
  });

  it('leaves nothing behind when it fails, so the same command works once the problem is fixed', async () => {
    const p = makeProject({ name: 'retry', fingerprint: { runtime: 'studio-0.1' }, nativeManifest });
    const host = await createHost({ dir: p.dir });
    p.write('home', screen('home', 'hi'));
    await host.checkpoint({ turn: 1, prompt: 'one' });
    await host.close();
    const target = newOut();
    const broken = exportProject({ project: p.dir, out: target, app: APP, repo: REPO, imports: () => Promise.reject(new Error('does not compile')) });
    await expect(broken).rejects.toThrow('does not compile');
    expect(readdirSync(resolve(target, '..'))).toEqual([]);
    await expect(run(target, { ...APP, bundleId: 'nope' }, p.dir)).rejects.toThrow(/not a valid app id/);
    mkdirSync(target); // an empty folder is fine too
    expect((await run(target, APP, p.dir)).out).toBe(target);
    expect(readdirSync(resolve(target, '..'))).toEqual(['app']);
  }, 60_000);

  it('exports plugins that share code, bundle a package with dependencies and use new Function', async () => {
    const p = makeProject({ name: 'shared', fingerprint: { runtime: 'studio-0.1' }, nativeManifest });
    // As pnpm installs it: "outer" is linked into node_modules, what it depends on is only next to it.
    const store = join(p.dir, 'node_modules', '.pnpm', 'outer@1.2.3', 'node_modules');
    const pkg = (name: string, version: string, code: string) => {
      mkdirSync(join(store, name), { recursive: true });
      writeFileSync(join(store, name, 'package.json'), JSON.stringify({ name, version, main: 'index.js' }));
      writeFileSync(join(store, name, 'index.js'), code);
    };
    pkg('outer', '1.2.3', "exports.outer = () => require('inner').inner()\n");
    pkg('inner', '4.5.6', "exports.inner = () => 'x'\n");
    symlinkSync(join(store, 'outer'), join(p.dir, 'node_modules', 'outer'));
    const host = await createHost({ dir: p.dir });
    // "home" comes before "timer" and "shared" isn't a plugin: it has no index.tsx.
    p.write('home', screen('home', 'hi', "import { fmt } from '../shared/format'\nimport { tick } from '../timer/tick'\n// @ts-ignore\nimport { outer } from 'outer'\nexport const all = [fmt, tick, outer, new Function('return 1')]"));
    p.write('timer', screen('timer', 'timer'));
    writeFileSync(join(p.dir, 'plugins', 'timer', 'tick.ts'), 'export const tick = 1\n');
    for (const d of ['shared', 'unused']) {
      mkdirSync(join(p.dir, 'plugins', d));
      writeFileSync(join(p.dir, 'plugins', d, 'format.ts'), 'export const fmt = (n: number) => String(n)\n');
    }
    const { errors } = await host.checkpoint({ turn: 1, prompt: 'one' });
    expect(Object.keys(errors).sort()).toEqual(['shared', 'unused']); // no index.tsx
    await host.close();
    const target = newOut();
    const r = await run(target, APP, p.dir);
    expect(r.plugins.map((x) => x.name)).toEqual(['home', 'timer']);
    expect(readdirSync(join(target, 'plugins')).sort()).toEqual(['home', 'shared', 'timer']);
    expect(r.warnings.join('\n')).toContain('plugins/shared is not a plugin but home imports from it');
    expect(r.bundled).toEqual(['outer']);
    expect(JSON.parse(readFileSync(join(target, 'package.json'), 'utf8')).dependencies).toMatchObject({ outer: '1.2.3' });
  }, 60_000);

  it('finds Studio code that slipped in', () => {
    writeFileSync(join(out, 'src', 'leak.ts'), "const ws = 'shapeshift://pair'\n");
    expect(findStudioCode(out)).toEqual(['src/leak.ts (shapeshift:\\/\\/)']);
  });
});
