// The native files generated from the capability table (docs/export.md §4.5): which packages an app
// keeps, its Info.plist, usage strings, xcconfig, Android manifest and properties.
import { NATIVE_MODULES, NATIVE_PACKAGES, STUDIO_FINGERPRINT, type NativePackage } from '@shapeshift/protocol';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { filterDependencies, nativeFiles, plistFile, selectPackages, STUDIO_APP, STUDIO_EXPORT_APP, type AppIdentity, type NativeTarget } from '../src/index.ts';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const STUDIO = join(ROOT, 'apps', 'studio');

const APP: AppIdentity = { name: 'Pushups', bundleId: 'com.example.pushups', version: '1.2.0', build: 7, team: 'ABCDE12345' };

/** A generated file that must be there. */
function file(files: Record<string, string>, path: string): string {
  const content = files[path];
  if (content === undefined) throw new Error(`not generated: ${path}`);
  return content;
}

/** Enough of an XML plist parser to compare generated and checked-in files by content. */
function parsePlist(xml: string): unknown {
  const tokens = [...xml.replace(/<\?xml[^>]*>|<!DOCTYPE[^>]*>/g, '').matchAll(/<(\/?)(\w+)(\/?)>([^<]*)/g)];
  let i = 0;
  const at = (n: number) => {
    const t = tokens[n];
    if (!t) throw new Error('plist ends early');
    return { close: t[1] === '/', tag: t[2]!, selfClosing: t[3] === '/', text: t[4]! };
  };
  const decode = (s: string) => s.replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&');
  const value = (): unknown => {
    const { tag, selfClosing, text } = at(i++);
    if (tag === 'true' || tag === 'false') return tag === 'true';
    if (tag === 'string' || tag === 'integer' || tag === 'real') {
      i++; // the closing tag
      return tag === 'string' ? decode(text) : Number(text);
    }
    if (tag === 'array') {
      const out: unknown[] = [];
      if (selfClosing) return out;
      while (!at(i).close) out.push(value());
      i++;
      return out;
    }
    if (tag === 'dict') {
      const out: Record<string, unknown> = {};
      if (selfClosing) return out;
      while (!at(i).close) {
        const key = decode(at(i).text);
        i += 2; // <key>, </key>
        out[key] = value();
      }
      i++;
      return out;
    }
    if (tag === 'plist') {
      const v = value();
      i++;
      return v;
    }
    throw new Error(`unexpected <${tag}>`);
  };
  return value();
}

describe('the capability table', () => {
  it('lists exactly the native packages the Studio depends on, at their installed versions', () => {
    const deps = Object.keys(JSON.parse(readFileSync(join(STUDIO, 'package.json'), 'utf8')).dependencies as Record<string, string>);
    // Native = autolinked: it has Android code or a podspec. react-native itself isn't autolinked.
    const native = deps.filter((name) => {
      if (name === 'react-native') return false;
      const dir = join(ROOT, 'node_modules', name);
      return existsSync(join(dir, 'android')) || (existsSync(dir) && readdirSync(dir).some((f) => f.endsWith('.podspec')));
    });
    expect(Object.keys(NATIVE_PACKAGES).sort()).toEqual(native.sort());
    for (const [name, p] of Object.entries(NATIVE_PACKAGES)) {
      const installed = JSON.parse(readFileSync(join(ROOT, 'node_modules', name, 'package.json'), 'utf8')) as { version: string };
      expect(`${name}@${p.version}`).toBe(`${name}@${installed.version}`);
    }
  });

  it('only requires packages that are in it', () => {
    const table: Readonly<Record<string, NativePackage>> = NATIVE_PACKAGES;
    for (const p of Object.values(table)) for (const r of p.requires ?? []) expect(Object.keys(table)).toContain(r);
  });

  it('keeps NATIVE_MODULES and the fingerprint to the modules plugins may import', () => {
    expect(NATIVE_MODULES).toEqual({
      'react-native-vision-camera': '5.2.4',
      'react-native-vision-camera-barcode-scanner': '5.2.4',
      'react-native-webview': '17.1.0',
      'react-native-haptic-feedback': '3.0.0',
      'react-native-svg': '15.16.0',
      'react-native-reanimated': '4.7.1',
      'react-native-worklets': '0.13.1',
      'react-native-gesture-handler': '3.4.0',
    });
    expect(STUDIO_FINGERPRINT.native).toBe(Object.entries(NATIVE_MODULES).map(([n, v]) => `${n}@${v}`).join(','));
  });
});

describe('selectPackages', () => {
  const always = ['@react-native-async-storage/async-storage', 'react-native-safe-area-context', 'react-native-screens'];

  it('keeps everything for the Studio', () => {
    expect(selectPackages('studio')).toEqual(Object.keys(NATIVE_PACKAGES).sort());
  });

  it('keeps only the shell packages for an export without native imports', () => {
    expect(selectPackages('export', [])).toEqual(always.sort());
  });

  it('adds what a used module requires, also when that is Studio-scoped', () => {
    expect(selectPackages('export', ['react-native-vision-camera-barcode-scanner'])).toEqual(
      [...always, 'react-native-vision-camera', 'react-native-vision-camera-barcode-scanner', 'react-native-nitro-modules', 'react-native-nitro-image'].sort(),
    );
    expect(selectPackages('export', ['react-native-reanimated'])).toContain('react-native-worklets');
  });

  it('refuses modules that are not in the build or not for plugins', () => {
    expect(() => selectPackages('export', ['react-native-maps'])).toThrow(/not a native module/);
    expect(() => selectPackages('export', ['react-native-image-picker'])).toThrow(/not a module plugins may import/);
  });

  it('filters package.json, leaving non-native dependencies alone', () => {
    const deps = { react: '19.3.0', 'react-native-webview': '17.1.0', 'react-native-svg': '15.16.0', cordis: '^4' };
    expect(filterDependencies(deps, ['react-native-svg'])).toEqual({ react: '19.3.0', 'react-native-svg': '15.16.0', cordis: '^4' });
  });
});

describe('nativeFiles for the Studio', () => {
  const { files } = nativeFiles({ app: STUDIO_APP, target: 'studio' });

  it('uses the Studio ids, the barcode scanner’s iOS version and no team', () => {
    expect(file(files, 'ios/ShapeshiftStudio.studio.xcconfig')).toContain('PRODUCT_BUNDLE_IDENTIFIER = com.getshapeshift.shapeshiftstudio\n');
    expect(file(files, 'ios/ShapeshiftStudio.studio.xcconfig')).toContain('IPHONEOS_DEPLOYMENT_TARGET = 15.5\n');
    expect(file(files, 'ios/ShapeshiftStudio.studio.xcconfig')).not.toContain('DEVELOPMENT_TEAM');
    expect(JSON.parse(file(files, 'ios/Podfile.properties.studio.json'))).toEqual({ 'ios.deploymentTarget': '15.5' });
    expect(file(files, 'android/app/shapeshift.studio.properties')).toContain('applicationId=com.getshapeshift.shapeshiftstudio\n');
  });
});

describe('the Studio project', () => {
  // `shapeshift native-files --target studio|export --out apps/studio` writes these.
  const targets: [NativeTarget, AppIdentity][] = [['studio', STUDIO_APP], ['export', STUDIO_EXPORT_APP]];
  const generated = targets.map(([target, app]) => nativeFiles({ app, target }).files);

  it.each(targets)('has the generated %s files, as the generator writes them', (target, app) => {
    for (const [path, content] of Object.entries(nativeFiles({ app, target }).files)) {
      expect(existsSync(join(STUDIO, path)), `${path}: run shapeshift native-files --target ${target} --out apps/studio`).toBe(true);
      expect(readFileSync(join(STUDIO, path), 'utf8'), `${path}: run shapeshift native-files --target ${target} --out apps/studio`).toBe(content);
    }
  });

  it('has no generated file the generator no longer makes', () => {
    const expected = generated.flatMap((files) => Object.keys(files)).sort();
    const walk = (dir: string): string[] =>
      readdirSync(join(STUDIO, dir), { withFileTypes: true }).flatMap((e) =>
        e.isDirectory() ? (['Pods', 'build', '.gradle'].includes(e.name) ? [] : walk(join(dir, e.name))) : [join(dir, e.name)],
      );
    // Every file name the generator uses carries the target.
    const name = /(^|\/)(Info|InfoPlist)\.\w+\.(plist|strings)$|\.\w+\.xcconfig$|^ios\/Podfile\.properties\.\w+\.json$|^android\/app\/shapeshift\.\w+\.properties$|^android\/app\/src\/(?!main\/)\w+\/(AndroidManifest|res\/values\/strings)\.xml$/;
    const onDisk = [...walk('ios'), ...walk('android')].filter((f) => name.test(f) && !f.includes('/Pods-'));
    expect(onDisk.sort()).toEqual(expected);
  });

  it('takes the generated values: none of them are set in the Xcode project, build.gradle or the main manifest', () => {
    const pbxproj = readFileSync(join(STUDIO, 'ios', 'ShapeshiftStudio.xcodeproj', 'project.pbxproj'), 'utf8');
    for (const key of ['INFOPLIST_FILE', 'PRODUCT_BUNDLE_IDENTIFIER', 'MARKETING_VERSION', 'CURRENT_PROJECT_VERSION', 'IPHONEOS_DEPLOYMENT_TARGET']) {
      expect(pbxproj, key).not.toMatch(new RegExp(`\\b${key} = `));
    }
    // Debug and Release are the Studio, Export the export variant, on the project level (the
    // target's base configuration is CocoaPods').
    const base = [...pbxproj.matchAll(/\/\* (\w+) \*\/ = \{\n\t\t\tisa = XCBuildConfiguration;\n\t\t\tbaseConfigurationReference = \w{24} \/\* ([^ ]+\.xcconfig) \*\//g)];
    expect(base.filter((m) => !m[2]!.startsWith('Pods-')).map((m) => `${m[1]} ${m[2]}`).sort()).toEqual([
      'Debug ShapeshiftStudio.studio.xcconfig',
      'Export ShapeshiftStudio.export.xcconfig',
      'Release ShapeshiftStudio.studio.xcconfig',
    ]);
    const gradle = readFileSync(join(STUDIO, 'android', 'app', 'build.gradle'), 'utf8');
    expect(gradle).not.toMatch(/applicationId "|versionCode \d|versionName "/);
    const main = readFileSync(join(STUDIO, 'android', 'app', 'src', 'main', 'AndroidManifest.xml'), 'utf8');
    expect([...main.matchAll(/<uses-permission android:name="([^"]+)"/g)].map((m) => m[1])).toEqual(['android.permission.INTERNET']);
  });
});

describe('nativeFiles for an export', () => {
  it('leaves out the Studio-only keys and every permission the app does not use', () => {
    const { packages, files } = nativeFiles({ app: APP, target: 'export', used: ['react-native-svg'] });
    expect(packages).not.toContain('react-native-vision-camera');
    expect(Object.keys(files).sort()).toEqual([
      'android/app/shapeshift.export.properties',
      'android/app/src/export/AndroidManifest.xml',
      'android/app/src/export/res/values/strings.xml',
      'ios/Podfile.properties.export.json',
      'ios/ShapeshiftStudio.export.xcconfig',
      'ios/ShapeshiftStudio/Info.export.plist',
    ]);
    const plist = parsePlist(file(files, 'ios/ShapeshiftStudio/Info.export.plist')) as Record<string, unknown>;
    expect(plist.CFBundleDisplayName).toBe('Pushups');
    expect(plist.CFBundleDevelopmentRegion).toBe('en');
    expect(plist).not.toHaveProperty('CFBundleLocalizations');
    expect(plist).not.toHaveProperty('CFBundleURLTypes');
    expect(plist).not.toHaveProperty('NSLocalNetworkUsageDescription');
    expect(plist).not.toHaveProperty('NSCameraUsageDescription');
    expect(plist.NSAppTransportSecurity).toEqual({ NSAllowsArbitraryLoads: false });
    expect(file(files, 'android/app/src/export/AndroidManifest.xml')).not.toContain('uses-permission');
    // No ML Kit: React Native's own minimum.
    expect(file(files, 'ios/ShapeshiftStudio.export.xcconfig')).toBe(
      [
        '// Generated by shapeshift from the native package table; do not edit.',
        'INFOPLIST_FILE = ShapeshiftStudio/Info.export.plist',
        'PRODUCT_BUNDLE_IDENTIFIER = com.example.pushups',
        'DEVELOPMENT_TEAM = ABCDE12345',
        'MARKETING_VERSION = 1.2.0',
        'CURRENT_PROJECT_VERSION = 7',
        'IPHONEOS_DEPLOYMENT_TARGET = 15.1',
        'SHAPESHIFT_TARGET = export',
        '',
      ].join('\n'),
    );
    expect(file(files, 'android/app/shapeshift.export.properties')).toContain('applicationId=com.example.pushups\nversionCode=7\nversionName=1.2.0\n');
  });

  it("gives a used module its permission and usage string, in the app's words when it has them", () => {
    const camera = nativeFiles({ app: APP, target: 'export', used: ['react-native-vision-camera'] });
    expect((parsePlist(file(camera.files, 'ios/ShapeshiftStudio/Info.export.plist')) as Record<string, unknown>).NSCameraUsageDescription).toBe(
      'Pushups uses the camera to take photos.',
    );
    expect(file(camera.files, 'android/app/src/export/AndroidManifest.xml')).toContain('<uses-permission android:name="android.permission.CAMERA" />');

    const own = nativeFiles({
      app: { ...APP, languages: ['en', 'nl'], usage: { NSCameraUsageDescription: { en: 'Counts your "pushups" & more.', nl: 'Telt je "opdrukken".' } } },
      target: 'export',
      used: ['react-native-vision-camera'],
    });
    const plist = parsePlist(file(own.files, 'ios/ShapeshiftStudio/Info.export.plist')) as Record<string, unknown>;
    expect(plist.NSCameraUsageDescription).toBe('Counts your "pushups" & more.');
    expect(plist.CFBundleLocalizations).toEqual(['en', 'nl']);
    expect(file(own.files, 'ios/ShapeshiftStudio/nl.lproj/InfoPlist.export.strings')).toContain('"NSCameraUsageDescription" = "Telt je \\"opdrukken\\".";\n');
  });

  it('removes permissions a library declares that the app does not need, and takes the highest iOS version', () => {
    const table: Record<string, NativePackage> = {
      shell: { version: '1.0.0', scope: 'always' },
      recorder: { version: '1.0.0', scope: 'plugin', ios: { minVersion: '16.0' }, android: { permissions: ['android.permission.CAMERA'], removePermissions: ['android.permission.RECORD_AUDIO'] } },
      mic: { version: '1.0.0', scope: 'plugin', ios: { minVersion: '15.4' }, android: { permissions: ['android.permission.RECORD_AUDIO'] } },
    };
    const one = nativeFiles({ app: APP, target: 'export', used: ['recorder'], packages: table });
    expect(file(one.files, 'android/app/src/export/AndroidManifest.xml')).toBe(
      [
        '<?xml version="1.0" encoding="utf-8"?>',
        '<!-- Generated by shapeshift from the native package table; do not edit. -->',
        '<manifest xmlns:android="http://schemas.android.com/apk/res/android" xmlns:tools="http://schemas.android.com/tools">',
        '    <uses-permission android:name="android.permission.CAMERA" />',
        '    <uses-permission android:name="android.permission.RECORD_AUDIO" tools:node="remove" />',
        '</manifest>',
        '',
      ].join('\n'),
    );
    expect(file(one.files, 'ios/ShapeshiftStudio.export.xcconfig')).toContain('IPHONEOS_DEPLOYMENT_TARGET = 16.0\n');
    // Another used module needs it: then it stays.
    const both = nativeFiles({ app: APP, target: 'export', used: ['recorder', 'mic'], packages: table });
    expect(file(both.files, 'android/app/src/export/AndroidManifest.xml')).not.toContain('tools:node="remove"');
  });

  it('refuses an empty usage string and a bad identity', () => {
    const app = { ...APP, usage: { NSCameraUsageDescription: { en: ' ' } } };
    expect(() => nativeFiles({ app, target: 'export', used: ['react-native-vision-camera'] })).toThrow(/NSCameraUsageDescription is empty/);
    expect(() => nativeFiles({ app: { ...APP, bundleId: 'pushups' }, target: 'export' })).toThrow(/not a valid app id/);
    expect(() => nativeFiles({ app: { ...APP, bundleId: 'com.example.push-ups' }, target: 'export' })).toThrow(/not a valid app id/);
    expect(() => nativeFiles({ app: { ...APP, version: 'v1' }, target: 'export' })).toThrow(/not a version/);
    expect(() => nativeFiles({ app: { ...APP, build: 0 }, target: 'export' })).toThrow(/whole number/);
  });

  it('escapes the app name for Android', () => {
    const { files } = nativeFiles({ app: { ...APP, name: "Sten's <Gym>" }, target: 'export' });
    expect(file(files, 'android/app/src/export/res/values/strings.xml')).toContain(`<string name="app_name">Sten\\'s &lt;Gym&gt;</string>`);
  });
});

it('writes plists the way Xcode does', () => {
  expect(plistFile({ b: [], a: { on: true, n: 2, s: 'x & y' } })).toBe(
    [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
      '<plist version="1.0">',
      '<dict>',
      '\t<key>a</key>',
      '\t<dict>',
      '\t\t<key>n</key>',
      '\t\t<integer>2</integer>',
      '\t\t<key>on</key>',
      '\t\t<true/>',
      '\t\t<key>s</key>',
      '\t\t<string>x &amp; y</string>',
      '\t</dict>',
      '\t<key>b</key>',
      '\t<array/>',
      '</dict>',
      '</plist>',
      '',
    ].join('\n'),
  );
});
