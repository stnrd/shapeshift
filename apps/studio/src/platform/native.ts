// The native modules in this binary that plugins may import, by package name. The list itself is
// NATIVE_MODULES (@shapeshift/target-react-native, with versions); `satisfies` makes a missing or extra entry
// here a type error. No per-plugin permission gate yet: any plugin can use the camera once the OS
// allows it. The web view is locked down for the page (./webview).
import type { NativeModuleId } from '@shapeshift/target-react-native/native';
import * as visionCamera from 'react-native-vision-camera';
import * as barcodeScanner from 'react-native-vision-camera-barcode-scanner';
import * as haptics from 'react-native-haptic-feedback';
import { webview } from './webview';
import * as svg from 'react-native-svg';
import * as reanimated from 'react-native-reanimated';
import * as worklets from 'react-native-worklets';
import * as gestureHandler from 'react-native-gesture-handler';
import * as imagePicker from 'react-native-image-picker';

export const nativeModules = {
  'react-native-vision-camera': visionCamera,
  'react-native-vision-camera-barcode-scanner': barcodeScanner,
  'react-native-webview': webview,
  'react-native-haptic-feedback': haptics,
  'react-native-svg': svg,
  'react-native-reanimated': reanimated,
  'react-native-worklets': worklets,
  'react-native-gesture-handler': gestureHandler,
  'react-native-image-picker': imagePicker,
} satisfies Record<NativeModuleId, unknown>;
