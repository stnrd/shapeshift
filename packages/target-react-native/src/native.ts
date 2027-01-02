// What is in the Studio's binary: its native packages, and the fingerprint made from them. No Node
// APIs: the Studio itself imports this file too (@shapeshift/target-react-native/native).
import type { Fingerprint } from '@shapeshift/protocol';

/** Who a native package in the Studio binary is for. */
export type NativeScope =
  | "plugin" // plugins may import it
  | "always" // the app shell needs it, in the Studio and in every export
  | "studio"; // not for plugins; in an export only when a package the app uses requires it

/** A native package in the Studio binary, with what it needs around it in the native projects. */
export interface NativePackage {
  /** The installed version (apps/studio/package.json). */
  version: string;
  scope: NativeScope;
  /** Other native packages it needs in the binary (its native peer dependencies). */
  requires?: readonly string[];
  ios?: {
    /** Lowest iOS version it supports, when that is higher than React Native's. */
    minVersion?: string;
    /** Info.plist usage strings it needs: key -> default text. `{name}` is the app's display name. */
    usage?: Readonly<Record<string, string>>;
  };
  android?: {
    /** Permissions the app has to declare for it. */
    permissions?: readonly string[];
    /** Permissions the library's own manifest declares that the app doesn't need. */
    removePermissions?: readonly string[];
  };
}

/**
 * Every native package in the Studio binary (the capability table). The one
 * list: NATIVE_MODULES, the fingerprint, the host's nativeManifest, the Studio's module map, the
 * pre-check mocks and the generated native files (Info.plist, Android manifest) all come from it.
 */
export const NATIVE_PACKAGES = {
  "react-native-vision-camera": {
    version: "5.2.4",
    scope: "plugin",
    requires: ["react-native-nitro-modules", "react-native-nitro-image"],
    ios: { usage: { NSCameraUsageDescription: "{name} uses the camera to take photos." } },
    android: { permissions: ["android.permission.CAMERA"] },
  },
  "react-native-vision-camera-barcode-scanner": {
    version: "5.2.4",
    scope: "plugin",
    requires: ["react-native-vision-camera"],
    ios: { minVersion: "15.5" }, // ML Kit
  },
  "react-native-webview": { version: "17.1.0", scope: "plugin" },
  "react-native-haptic-feedback": { version: "3.0.0", scope: "plugin" },
  "react-native-svg": { version: "15.16.0", scope: "plugin" },
  "react-native-reanimated": { version: "4.7.1", scope: "plugin", requires: ["react-native-worklets"] },
  "react-native-worklets": { version: "0.13.1", scope: "plugin" },
  "react-native-gesture-handler": { version: "3.4.0", scope: "plugin" },
  // The chat attaches a picture to a message, so this one is for plugins: an app may pick one too
  // (it is the same permission either way; the Studio itself no longer uses it).
  "react-native-image-picker": {
    version: "8.3.0",
    scope: "plugin",
    ios: {
      usage: {
        NSCameraUsageDescription: "{name} uses the camera to take photos.",
        NSPhotoLibraryUsageDescription: "{name} lets you pick photos from your library.",
      },
    },
  },

  "@react-native-async-storage/async-storage": { version: "3.1.1", scope: "always" },
  "react-native-safe-area-context": { version: "5.11.0", scope: "always" },
  "react-native-screens": { version: "4.30.1", scope: "always" },

  "react-native-nitro-modules": { version: "0.37.1", scope: "studio" },
  "react-native-nitro-image": { version: "0.15.2", scope: "studio", requires: ["react-native-nitro-modules"] },
} as const satisfies Record<string, NativePackage>;

export type NativePackageId = keyof typeof NATIVE_PACKAGES;

/** The native packages plugins may import. */
export type NativeModuleId = {
  [K in NativePackageId]: (typeof NATIVE_PACKAGES)[K]["scope"] extends "plugin" ? K : never;
}[NativePackageId];

/** Native modules in the Studio binary that plugins may import: name -> version. */
export const NATIVE_MODULES = Object.fromEntries(
  Object.entries(NATIVE_PACKAGES)
    .filter(([, p]) => p.scope === "plugin")
    .map(([name, p]) => [name, p.version]),
) as { readonly [K in NativeModuleId]: (typeof NATIVE_PACKAGES)[K]["version"] };

/** What the current Studio build reports in `hello`. */
export const STUDIO_FINGERPRINT: Fingerprint = {
  runtime: "studio-0.2",
  rn: "0.88.1",
  hermes: "260318099.0.5",
  native: Object.entries(NATIVE_MODULES)
    .map(([name, version]) => `${name}@${version}`)
    .join(","),
};

/**
 * Earlier Studio builds the host also accepts: STUDIO_FINGERPRINT as it was in them. A new build
 * takes days to reach every phone, so list the previous one here when making one, and drop it when
 * it is hardly used anymore. The agent only uses native modules that every build here has too, so a
 * module added in the new build becomes available when the older ones are dropped.
 *
 * Only list a build that runs what the host compiles now: not one with another React Native
 * major/minor version or Hermes bytecode, or with a native module whose changed version plugins notice.
 */
export const OLDER_STUDIO_BUILDS: readonly Fingerprint[] = [];
