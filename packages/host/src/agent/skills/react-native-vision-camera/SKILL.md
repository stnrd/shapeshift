---
name: react-native-vision-camera
description: How to use the camera in a plugin with react-native-vision-camera v5, the version in this Studio. Covers the camera preview, permission, taking photos, torch and zoom. Load this before you import react-native-vision-camera.
---

# Camera (react-native-vision-camera v5)

The Studio has VisionCamera **v5**. Most examples online are for v4 and don't work here:

- There is no `photo`, `video` or `codeScanner` prop on `<Camera>`, and no `useCodeScanner`.
  Features are **outputs**: create them with a hook and pass them as `outputs={[...]}`.
- There is no `camera.current.takePhoto()`. Take photos with the photo output (below).
- To scan barcodes / QR codes, also load the `react-native-vision-camera-barcode-scanner` skill.

## Rules

- Ask for permission when the camera screen opens, and show the camera only once it is granted.
  If it was denied before (`canRequestPermission` is false), say it can be turned on in Settings.
- Show the camera only while it's visible: `isActive={false}` (or don't render it) on other
  screens, so the camera turns off.
- Give `<Camera>` a size, e.g. `style={{ flex: 1 }}` or a fixed height.
- Arrays and objects passed to the hooks go at module level or in `useMemo`, not inline.

## Preview with permission

```tsx
import { useEffect } from 'react'
import { Text, View } from 'react-native'
import { Camera, useCameraDevice, useCameraPermission } from 'react-native-vision-camera'

function CameraScreen() {
  const { hasPermission, canRequestPermission, requestPermission } = useCameraPermission()
  const device = useCameraDevice('back') // or 'front'
  useEffect(() => { if (!hasPermission && canRequestPermission) requestPermission() }, [hasPermission, canRequestPermission])

  if (!hasPermission) return <Text>Camera access is off. Allow it in Settings.</Text>
  if (!device) return <Text>Starting the camera…</Text>
  return <Camera style={{ flex: 1 }} isActive device={device} />
}
```

## Taking a photo

```tsx
import { Image, Pressable, Text } from 'react-native'
import { Camera, usePhotoOutput } from 'react-native-vision-camera'

const photoOutput = usePhotoOutput({ qualityPrioritization: 'balanced' })
// <Camera style={{ flex: 1 }} isActive device={device} outputs={[photoOutput]} />

const file = await photoOutput.capturePhotoToFile({ flashMode: 'off' }, {}) // flashMode: 'off' | 'on' | 'auto'
// file.filePath is a path, not a URL:
<Image source={{ uri: 'file://' + file.filePath }} style={{ width: 120, height: 160 }} />
```

The file is temporary. To keep a photo, store its path in `useData` and accept that the OS may
remove it later; don't store the image itself in `useData`.

## Torch, zoom and other props

`<Camera>` props besides `device`, `isActive`, `outputs` and `style`:

- `torchMode`: `'on' | 'off'`
- `zoom`: a number between `device.minZoom` and `device.maxZoom` (`device.neutralZoom` is 1x)
- `enableNativeZoomGesture`, `enableNativeTapToFocusGesture`: booleans
- `onStarted`, `onStopped`, `onError(error)`

`device.hasTorch` and `device.hasFlash` tell you whether the camera has them.
