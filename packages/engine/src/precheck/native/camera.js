// react-native-vision-camera and its barcode scanner, mocked for the smoke test. The real packages
// are Nitro modules (native only). Here: one back camera, permission already granted, components
// that render a plain View, and outputs that never produce a frame or a barcode.
// Exports not listed below still resolve (fallback), so a plugin using a rarer API doesn't fail to load.
import React from 'react'
import { View } from 'react-native'
import { calls } from './modules.js'

const call = (name) => calls.push('camera.' + name)
const noop = () => {}
const resolved = (value) => () => Promise.resolve(value)

const DEVICE = {
  id: 'precheck-back', position: 'back', name: 'Back Camera', hasFlash: true, hasTorch: true,
  minZoom: 1, maxZoom: 10, neutralZoom: 1, physicalDevices: ['wide-angle-camera'],
  formats: [], supportsFocus: true, isMultiCam: false,
}
const PERMISSION = { status: 'authorized', hasPermission: true, canRequestPermission: false, requestPermission: resolved(true) }
const output = (kind) => ({ kind, dispose: noop })

// `<Camera>` and `<CodeScanner>`: a View in place of the preview, with the props the agent set as testID.
const view = (name) => {
  const C = (props) => {
    call(name)
    return React.createElement(View, { testID: props.testID ?? name, style: props.style }, props.children)
  }
  C.displayName = name
  return C
}

// Unknown exports are created once and kept: a new component on every access would remount.
const fallback = (target) =>
  new Proxy(target, {
    get(t, key) {
      if (key in t || typeof key === 'symbol' || key === '__esModule' || key === 'default' || key === 'then') return t[key]
      t[key] = /^use[A-Z]/.test(key) ? () => (call(key), {}) : /^[A-Z]/.test(key) ? view(key) : () => (call(key), undefined)
      return t[key]
    },
  })

export const visionCamera = fallback({
  Camera: view('Camera'),
  useCameraDevice: (position = 'back') => (call('useCameraDevice'), position === 'back' ? DEVICE : undefined),
  useCameraDevices: () => [DEVICE],
  getCameraDevice: (devices, position = 'back') => devices.find((d) => d.position === position),
  useCameraPermission: () => PERMISSION,
  useMicrophonePermission: () => PERMISSION,
  useLocationPermission: () => PERMISSION,
  usePhotoOutput: () => ({
    ...output('photo'),
    capturePhoto: resolved({ width: 1, height: 1, saveToTemporaryFileAsync: resolved('/tmp/precheck.jpg'), dispose: noop }),
    capturePhotoToFile: resolved({ filePath: '/tmp/precheck.jpg', width: 1, height: 1 }),
  }),
  usePreviewOutput: () => output('preview'),
  useVideoOutput: () => output('video'),
  useFrameOutput: () => output('frame'),
  useObjectOutput: () => output('object'),
  useCamera: () => ({ device: DEVICE, controller: undefined }),
  useOrientation: () => 'up',
  VisionCamera: {
    cameraPermissionStatus: 'authorized',
    microphonePermissionStatus: 'authorized',
    requestCameraPermission: resolved(true),
    requestMicrophonePermission: resolved(true),
  },
})

export const barcodeScanner = fallback({
  useBarcodeScannerOutput: () => (call('useBarcodeScannerOutput'), output('barcode-scanner')),
  useBarcodeScanner: () => ({ dispose: noop }),
  CodeScanner: view('CodeScanner'),
})
