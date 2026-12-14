// shapeshift export (docs/export.md §5): a project at a checkpoint -> a React Native project in a
// new git repo, with the versions of the plugins the phone runs, no Studio code and only the
// native modules the plugins use. Installing and building it is too slow for a unit test; the
// result was bundled by hand for Android and iOS.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { exportProject, findStudioCode, type AppIdentity, type ExportResult } from '@shapeshift/export';
import { NATIVE_MODULES } from '@shapeshift/protocol';
import { compilePlugin } from '../src/compiler.ts';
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
const run = (out = newOut(), app = APP) =>
  exportProject({ project: project.dir, out, app, repo: REPO, imports: async (entry) => (await compilePlugin(entry, { nativeManifest })).imports });

let result: ExportResult;
let out: string;
const read = (p: string) => readFileSync(join(out, p), 'utf8');

beforeAll(async () => {
  const host = await createHost({ dir: project.dir });
  project.write('home', screen('home', 'version one'));
  project.write('photo', camera);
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

describe('shapeshift export', () => {
  it('takes each plugin at the version the phone runs, not the newer source at HEAD', () => {
    expect(result.plugins.map((p) => p.name)).toEqual(['home', 'photo']);
    expect(read('plugins/home/index.tsx')).toContain('version one');
    expect(read('src/exported-plugins.ts')).toMatch(/import plugin0 from '..\/plugins\/home';\nimport plugin1 from '..\/plugins\/photo';/);
    expect(JSON.parse(read('shapeshift-export.json')).plugins.home.hash).toBe(result.plugins[0]!.hash);
  });

  it('leaves the Studio out: its own files, packages and the runtime loader', () => {
    for (const f of ['src/state', 'src/demo', 'src/ui/sheet', 'src/platform/storage.ts', '__tests__', 'tsconfig.export.json']) expect(existsSync(join(out, f)), f).toBe(false);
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
    expect(read('ios/ShapeshiftStudio/Info.export.plist')).toContain('Lift Log uses the camera');
    expect(read('ios/ShapeshiftStudio/Info.export.plist')).not.toMatch(/NSLocalNetworkUsageDescription|CFBundleURLSchemes/);
    expect(read('android/app/src/main/AndroidManifest.xml')).toContain('android.permission.CAMERA');
    expect(read('babel.config.js')).not.toContain('worklets');
    expect(read('src/exported-plugins.ts')).toContain('export const Root = View;');
    expect(existsSync(join(out, 'src/platform/webview.tsx'))).toBe(false);
  });

  it("uses the app's identity, not the Studio's", () => {
    const xcconfig = read('ios/ShapeshiftStudio.export.xcconfig');
    expect(xcconfig).toContain('PRODUCT_BUNDLE_IDENTIFIER = com.example.liftlog\n');
    expect(xcconfig).toContain('MARKETING_VERSION = 2.1\n');
    expect(xcconfig).toContain('CURRENT_PROJECT_VERSION = 7\n');
    expect(xcconfig).toContain('IPHONEOS_DEPLOYMENT_TARGET = 15.1\n'); // React Native's: the camera needs no more
    expect(read('android/app/shapeshift.export.properties')).toContain('applicationId=com.example.liftlog\nversionCode=7\nversionName=2.1\n');
    expect(read('android/app/src/main/res/values/strings.xml')).toContain('>Lift Log<');
    expect(JSON.parse(read('app.json')).displayName).toBe('Lift Log');
  });

  it('builds one target, its own: no Studio configuration, flavor or team', () => {
    const pbxproj = read('ios/ShapeshiftStudio.xcodeproj/project.pbxproj');
    expect(pbxproj).not.toMatch(/DEVELOPMENT_TEAM|getshapeshift|\.studio\.|\/\* Export \*\//);
    // Debug and Release, on the project and the target, both on the app's xcconfig.
    expect([...pbxproj.matchAll(/^\t\t\w{24} \/\* (\w+) \*\/ = \{\n\t\t\tisa = XCBuildConfiguration;/gm)].map((m) => m[1])).toEqual(['Debug', 'Release', 'Debug', 'Release']);
    expect(pbxproj.match(/baseConfigurationReference = \w{24} \/\* ShapeshiftStudio\.export\.xcconfig \*\//g)).toHaveLength(2);
    expect(pbxproj).toContain('path = ShapeshiftStudio/Info.export.plist;');
    expect(read('ios/Podfile')).not.toContain('Export');
    for (const f of ['ios/ShapeshiftStudio.studio.xcconfig', 'ios/ShapeshiftStudio/Info.studio.plist', 'ios/ShapeshiftStudio/Info.plist', 'ios/Podfile.properties.studio.json', 'android/app/shapeshift.studio.properties', 'android/app/src/studio', 'android/app/src/export']) {
      expect(existsSync(join(out, f)), f).toBe(false);
    }
    expect(JSON.parse(read('ios/Podfile.properties.export.json'))).toEqual({ 'ios.deploymentTarget': '15.1' });
  });

  it('finds node_modules in its own folder, not two folders up as in the Studio workspace', () => {
    expect(read('android/settings.gradle')).toContain('includeBuild("../node_modules/@react-native/gradle-plugin")');
    expect(read('android/app/build.gradle')).toContain('reactNativeDir = file("../../node_modules/react-native")');
    expect(read('ios/ShapeshiftStudio.xcodeproj/project.pbxproj')).toContain('REACT_NATIVE_PATH = "${PODS_ROOT}/../../node_modules/react-native";');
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

  it('finds Studio code that slipped in', () => {
    writeFileSync(join(out, 'src', 'leak.ts'), "const ws = 'shapeshift://pair'\n");
    expect(findStudioCode(out)).toEqual(['src/leak.ts (shapeshift:\\/\\/)']);
  });
});
