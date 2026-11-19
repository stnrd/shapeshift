// The native modules in this binary that plugins may import, by package name. The list itself is
// NATIVE_MODULES (@shapeshift/protocol, with versions); `satisfies` makes a missing or extra entry
// here a type error. No per-plugin permission gate yet: any plugin can use the camera once the OS
// allows it (docs/native-modules.md §4). The web view is locked down for the page (./webview).
import type { NativeModuleId } from '@shapeshift/runtime';
import * as visionCamera from 'react-native-vision-camera';
import * as barcodeScanner from 'react-native-vision-camera-barcode-scanner';
import * as haptics from 'react-native-haptic-feedback';
import { webview } from './webview';

export const nativeModules = {
  'react-native-vision-camera': visionCamera,
  'react-native-vision-camera-barcode-scanner': barcodeScanner,
  'react-native-webview': webview,
  'react-native-haptic-feedback': haptics,
} satisfies Record<NativeModuleId, unknown>;
