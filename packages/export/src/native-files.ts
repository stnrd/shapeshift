// The native files that differ per app, generated from the capability table (NATIVE_PACKAGES in
// @shapeshift/protocol) and the app's identity. See docs/export.md §4.5, "Generating the native
// files from the table".
//
// Autolinking already turns package.json into the Gradle and CocoaPods dependencies, so the table
// mainly decides which native packages stay in package.json (selectPackages). What's generated is
// what autolinking doesn't do: usage strings, permissions, the app's name, id and version.
//
//   target 'studio': the Studio, every package in the table (the fat app) plus the Studio-only keys
//   target 'export': an exported app, only the "always" packages, the ones its plugins import, and
//                    what those require
//
// Every output file name carries the target, so one project can hold both (the Studio's Export
// build configuration and flavor, §4.3). Nothing here touches project.pbxproj or build.gradle:
// those read the generated xcconfig and properties.
import { NATIVE_PACKAGES, type NativePackage } from '@shapeshift/protocol';

export type NativeTarget = 'studio' | 'export';

/** Who the app is: from the workspace's shapeshift.json for an export, STUDIO_APP for the Studio. */
export interface AppIdentity {
  /** Display name, under the icon. */
  name: string;
  /** iOS bundle id. Also the Android applicationId, unless androidId is set. */
  bundleId: string;
  androidId?: string;
  /** "1.0" or "1.0.0": CFBundleShortVersionString, versionName. */
  version: string;
  /** CFBundleVersion, versionCode. */
  build: number;
  /** Apple team id. Left out of the xcconfig when not set. */
  team?: string;
  /** The languages the app has. The first is the development language. Default ['en']. */
  languages?: string[];
  /** Usage strings for this app: plist key -> language -> text. Overrides the table's defaults. */
  usage?: Record<string, Record<string, string>>;
}

/** The Studio itself. */
export const STUDIO_APP: AppIdentity = {
  name: 'Shapeshift Studio',
  bundleId: 'com.getshapeshift.shapeshiftstudio',
  androidId: 'com.getshapeshift.shapeshiftstudio',
  version: '1.0',
  build: 1,
  languages: ['en', 'nl'],
  usage: {
    NSCameraUsageDescription: {
      en: 'Shapeshift Studio uses the camera to scan the pairing code your computer shows, to take a photo to show in the chat, and in the apps you build that use the camera.',
    },
  },
};

/**
 * The export variant built from the Studio project itself (its Export configuration and export
 * flavor, docs/export.md §4.3): the export shell without plugins, with its own id so it installs
 * next to the Studio. A real export uses the app's identity instead.
 */
export const STUDIO_EXPORT_APP: AppIdentity = {
  name: 'Shapeshift Export',
  bundleId: 'com.getshapeshift.shapeshiftexport',
  version: '1.0',
  build: 1,
};

/** What only the Studio has: the device link on the local network and the pairing link. */
const STUDIO_SHELL = {
  usage: {
    NSLocalNetworkUsageDescription:
      'Shapeshift Studio connects to the Shapeshift host on your local network to receive the app you are building.',
  },
  urlTypes: [{ CFBundleURLName: 'com.shapeshift.studio', CFBundleURLSchemes: ['shapeshift'] }],
};

/** React Native 0.88's lowest iOS version (min_ios_version_supported). */
const RN_MIN_IOS = '15.1';

export interface NativeFilesOptions {
  app: AppIdentity;
  target: NativeTarget;
  /** Export only: the native modules the plugins import (the union of their imports.native). */
  used?: readonly string[];
  /** The Xcode target's folder under ios/. */
  iosTarget?: string;
  /** The capability table. Tests pass their own. */
  packages?: Readonly<Record<string, NativePackage>>;
}

export interface NativeFiles {
  /** The native packages that stay in package.json, sorted. */
  packages: string[];
  /** Path (from the app's root) -> content. */
  files: Record<string, string>;
}

/** The native packages the app's binary needs. */
export function selectPackages(
  target: NativeTarget,
  used: readonly string[] = [],
  table: Readonly<Record<string, NativePackage>> = NATIVE_PACKAGES,
): string[] {
  if (target === 'studio') return Object.keys(table).sort();
  const keep = new Set<string>();
  const add = (name: string, from?: string) => {
    if (keep.has(name)) return;
    const p = table[name];
    if (!p) throw new Error(from ? `${from} requires "${name}", which is not in the table` : `"${name}" is not a native module in this Studio build`);
    keep.add(name);
    for (const r of p.requires ?? []) add(r, name);
  };
  for (const name of used) {
    if (table[name] && table[name].scope !== 'plugin') throw new Error(`"${name}" is not a module plugins may import`);
    add(name);
  }
  for (const [name, p] of Object.entries(table)) if (p.scope === 'always') add(name);
  return [...keep].sort();
}

/** Drop the table's native packages the app doesn't need from package.json's dependencies. */
export function filterDependencies(
  dependencies: Record<string, string>,
  keep: readonly string[],
  table: Readonly<Record<string, NativePackage>> = NATIVE_PACKAGES,
): Record<string, string> {
  return Object.fromEntries(Object.entries(dependencies).filter(([name]) => !(name in table) || keep.includes(name)));
}

export function nativeFiles(opts: NativeFilesOptions): NativeFiles {
  const { app, target, iosTarget = 'ShapeshiftStudio' } = opts;
  const table: Readonly<Record<string, NativePackage>> = opts.packages ?? NATIVE_PACKAGES;
  checkIdentity(app);
  const packages = selectPackages(target, opts.used, table);
  const used = packages.map((name) => table[name]!);
  const languages = app.languages?.length ? app.languages : ['en'];
  const dev = languages[0]!;

  // Usage strings: the app's own text, else the table's default (the first package that has one).
  const defaults: Record<string, string> = { ...(target === 'studio' ? STUDIO_SHELL.usage : {}) };
  for (const p of used) for (const [key, text] of Object.entries<string>(p.ios?.usage ?? {})) defaults[key] ??= text;
  const usageText = (key: string, lang: string): string | undefined =>
    app.usage?.[key]?.[lang] ?? (lang === dev ? defaults[key]?.replaceAll('{name}', app.name) : undefined);
  for (const key of Object.keys(defaults)) {
    if (!usageText(key, dev)?.trim()) throw new Error(`usage string ${key} is empty`); // App Review flags empty ones
  }

  const minIOS = [RN_MIN_IOS, ...used.map((p) => p.ios?.minVersion).filter((v): v is string => !!v)].sort(compareVersions).at(-1)!;

  const plist: PlistDict = {
    CADisableMinimumFrameDurationOnPhone: true,
    CFBundleDevelopmentRegion: dev,
    CFBundleDisplayName: app.name,
    CFBundleExecutable: '$(EXECUTABLE_NAME)',
    CFBundleIdentifier: '$(PRODUCT_BUNDLE_IDENTIFIER)',
    CFBundleInfoDictionaryVersion: '6.0',
    CFBundleName: '$(PRODUCT_NAME)',
    CFBundlePackageType: 'APPL',
    CFBundleShortVersionString: '$(MARKETING_VERSION)',
    CFBundleSignature: '????',
    CFBundleVersion: '$(CURRENT_PROJECT_VERSION)',
    LSRequiresIPhoneOS: true,
    NSAppTransportSecurity: { NSAllowsArbitraryLoads: false, ...(target === 'studio' ? { NSAllowsLocalNetworking: true } : {}) },
    RCTNewArchEnabled: true,
    UIApplicationSceneManifest: {
      UIApplicationSupportsMultipleScenes: false,
      UISceneConfigurations: {
        UIWindowSceneSessionRoleApplication: [
          { UISceneConfigurationName: 'Default Configuration', UISceneDelegateClassName: '$(PRODUCT_MODULE_NAME).SceneDelegate' },
        ],
      },
    },
    UILaunchStoryboardName: 'LaunchScreen',
    UIRequiredDeviceCapabilities: ['arm64'],
    UISupportedInterfaceOrientations: ['UIInterfaceOrientationPortrait'],
    'UISupportedInterfaceOrientations~ipad': [
      'UIInterfaceOrientationLandscapeLeft',
      'UIInterfaceOrientationLandscapeRight',
      'UIInterfaceOrientationPortrait',
      'UIInterfaceOrientationPortraitUpsideDown',
    ],
    UIViewControllerBasedStatusBarAppearance: true,
  };
  if (languages.length > 1) plist.CFBundleLocalizations = languages;
  if (target === 'studio') plist.CFBundleURLTypes = STUDIO_SHELL.urlTypes;
  for (const key of Object.keys(defaults)) plist[key] = usageText(key, dev)!;

  const files: Record<string, string> = {};
  files[`ios/${iosTarget}/Info.${target}.plist`] = plistFile(plist);

  // Translated usage strings. Only languages with a text of their own: the rest falls back to the
  // development language. A new .lproj has to be added to the Xcode project once (on a Mac).
  for (const lang of languages.slice(1)) {
    const lines = Object.keys(defaults)
      .sort()
      .flatMap((key) => {
        const text = app.usage?.[key]?.[lang];
        return text ? [`"${key}" = "${stringsEscape(text)}";`] : [];
      });
    if (lines.length) files[`ios/${iosTarget}/${lang}.lproj/InfoPlist.${target}.strings`] = `${GENERATED_SLASH}\n${lines.join('\n')}\n`;
  }

  files[`ios/${iosTarget}.${target}.xcconfig`] = [
    GENERATED_SLASH,
    `INFOPLIST_FILE = ${iosTarget}/Info.${target}.plist`,
    `PRODUCT_BUNDLE_IDENTIFIER = ${app.bundleId}`,
    ...(app.team ? [`DEVELOPMENT_TEAM = ${app.team}`] : []),
    `MARKETING_VERSION = ${app.version}`,
    `CURRENT_PROJECT_VERSION = ${app.build}`,
    `IPHONEOS_DEPLOYMENT_TARGET = ${minIOS}`,
    // Build settings reach the bundle script as environment variables: Metro's export mode.
    `SHAPESHIFT_TARGET = ${target}`,
    '',
  ].join('\n');

  // The Podfile reads this for `platform :ios` (Expo uses the same file name and key).
  files[`ios/Podfile.properties.${target}.json`] = JSON.stringify({ 'ios.deploymentTarget': minIOS }, null, 2) + '\n';

  // Android: a flavor manifest that the manifest merger adds to src/main (which keeps INTERNET).
  const permissions = [...new Set(used.flatMap((p) => p.android?.permissions ?? []))].sort();
  const removed = [...new Set(used.flatMap((p) => p.android?.removePermissions ?? []))].filter((p) => !permissions.includes(p)).sort();
  files[`android/app/src/${target}/AndroidManifest.xml`] = [
    GENERATED_XML,
    '<manifest xmlns:android="http://schemas.android.com/apk/res/android"' + (removed.length ? ' xmlns:tools="http://schemas.android.com/tools"' : '') + '>',
    ...permissions.map((p) => `    <uses-permission android:name="${attrEscape(p)}" />`),
    ...removed.map((p) => `    <uses-permission android:name="${attrEscape(p)}" tools:node="remove" />`),
    '</manifest>',
    '',
  ].join('\n');

  // Flavor resources override src/main's app_name.
  files[`android/app/src/${target}/res/values/strings.xml`] = [
    GENERATED_XML,
    '<resources>',
    `    <string name="app_name">${androidStringEscape(app.name)}</string>`,
    '</resources>',
    '',
  ].join('\n');

  // build.gradle reads these into the flavor's applicationId, versionCode and versionName.
  files[`android/app/shapeshift.${target}.properties`] = [
    GENERATED_HASH,
    `applicationId=${app.androidId ?? app.bundleId}`,
    `versionCode=${app.build}`,
    `versionName=${app.version}`,
    '',
  ].join('\n');

  return { packages, files };
}

const GENERATED = 'Generated by shapeshift from the native package table; do not edit.';
const GENERATED_SLASH = `// ${GENERATED}`;
const GENERATED_HASH = `# ${GENERATED}`;
const GENERATED_XML = `<?xml version="1.0" encoding="utf-8"?>\n<!-- ${GENERATED} -->`;

const ID_PART = /^[A-Za-z][A-Za-z0-9_]*$/;

function checkIdentity(app: AppIdentity) {
  if (!app.name.trim()) throw new Error('the app needs a name');
  for (const id of [app.bundleId, app.androidId ?? app.bundleId]) {
    // The rules both stores accept: iOS also allows "-", Android doesn't.
    const parts = id.split('.');
    if (parts.length < 2 || !parts.every((p) => ID_PART.test(p))) throw new Error(`"${id}" is not a valid app id (like com.example.myapp)`);
  }
  if (!/^\d+(\.\d+){0,2}$/.test(app.version)) throw new Error(`"${app.version}" is not a version (like 1.0.0)`);
  if (!Number.isInteger(app.build) || app.build < 1 || app.build > 2_100_000_000) throw new Error(`build ${app.build} must be a whole number from 1`);
}

function compareVersions(a: string, b: string) {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d) return d;
  }
  return 0;
}

// ---------------- formats ----------------

type PlistValue = string | number | boolean | PlistValue[] | PlistDict;
interface PlistDict {
  [key: string]: PlistValue;
}

/** An XML property list the way Xcode writes it: tabs, keys sorted. */
export function plistFile(root: PlistDict): string {
  const out: string[] = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
    '<plist version="1.0">',
  ];
  const write = (v: PlistValue, depth: number) => {
    const tab = '\t'.repeat(depth);
    if (typeof v === 'boolean') out.push(`${tab}<${v}/>`);
    else if (typeof v === 'number') out.push(`${tab}<${Number.isInteger(v) ? 'integer' : 'real'}>${v}</${Number.isInteger(v) ? 'integer' : 'real'}>`);
    else if (typeof v === 'string') out.push(`${tab}<string>${xmlEscape(v)}</string>`);
    else if (Array.isArray(v)) {
      if (!v.length) return out.push(`${tab}<array/>`);
      out.push(`${tab}<array>`);
      for (const item of v) write(item, depth + 1);
      out.push(`${tab}</array>`);
    } else {
      out.push(`${tab}<dict>`);
      for (const [key, item] of Object.entries(v).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
        out.push(`${tab}\t<key>${xmlEscape(key)}</key>`);
        write(item, depth + 1);
      }
      out.push(`${tab}</dict>`);
    }
  };
  write(root, 0);
  out.push('</plist>', '');
  return out.join('\n');
}

const xmlEscape = (s: string) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
const attrEscape = (s: string) => xmlEscape(s).replaceAll('"', '&quot;');
const stringsEscape = (s: string) => s.replaceAll('\\', '\\\\').replaceAll('"', '\\"').replaceAll('\n', '\\n');
/** Android string resources also treat ' and a leading @ or ? specially. */
const androidStringEscape = (s: string) => xmlEscape(s).replaceAll('"', '\\"').replaceAll("'", "\\'").replace(/^([@?])/, '\\$1');
