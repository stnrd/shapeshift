---
name: react-native-image-picker
description: How to let the user pick a photo from the library or take one with the camera in a plugin with react-native-image-picker v8, the version in this Studio. Covers the two launch functions, their options, the assets they answer, cancelling and errors, and why the result is a temporary file. Load this before you import react-native-image-picker.
---

# Picking photos (react-native-image-picker v8)

The Studio has react-native-image-picker **v8**. Not `expo-image-picker`: that isn't in the
Studio, and its API (`launchImageLibraryAsync(...)`) doesn't work here.

## Rules

- `import { launchCamera, launchImageLibrary } from 'react-native-image-picker'` (named imports).
- The picker belongs to the phone's own UI: it opens over your screen and comes back with a result.
  It's an event handler thing, never something to call during render.
- Ask for the size you need with `maxWidth` / `maxHeight` (right in the picker) instead of picking
  a 4000 px photo and shrinking it in JavaScript: memory on the phone is the real limit.
- The result's `uri` is a **temporary** file. Copy or upload it before the app closes; don't keep
  the uri as if it were permanent.
- Cancel is not an error: `didCancel: true` comes back when the user backs out. Do nothing.
- Permissions come with the app: the camera and the photo library are already declared, so don't
  add anything for them.

## A photo from the library

```tsx
import { useState } from 'react'
import { Image, Pressable, Text } from 'react-native'
import { launchImageLibrary, type Asset } from 'react-native-image-picker'

function PickPhoto() {
  const [photo, setPhoto] = useState<Asset | null>(null)

  const pick = async () => {
    const result = await launchImageLibrary({ mediaType: 'photo', selectionLimit: 1, maxWidth: 1568, maxHeight: 1568 })
    if (result.didCancel) return
    if (result.errorCode) return setError(result.errorMessage ?? result.errorCode)
    setPhoto(result.assets?.[0] ?? null)
  }

  return (
    <Pressable onPress={pick}>
      {photo ? <Image source={{ uri: photo.uri }} style={{ width: 200, height: 200 }} /> : <Text>Pick a photo</Text>}
    </Pressable>
  )
}
```

## The camera

`await launchCamera({ mediaType: 'photo', saveToPhotos: false, cameraType: 'back' })` answers the
same shape. Only ask for the camera when the user asked to take a photo; a picker that opens the
camera unasked is surprising. `saveToPhotos: true` also puts it in the phone's library (Android
needs the library permission for that; leave it off unless the user wants it there).

## Options that matter

| Option | What it does |
|---|---|
| `mediaType` | `'photo'`, `'video'` or `'mixed'`. Video and mixed are slow to prepare; ask only if the app needs them. |
| `selectionLimit` | How many photos at once. `0` = no limit. The default is 1. |
| `maxWidth`, `maxHeight` | The picker's own resize, in pixels. Keeps big photos out of memory. |
| `quality` | JPEG quality 0 to 1, for the resized copy. |
| `includeBase64` | Puts the bytes in `asset.base64` too. Only for something that needs a data string, and only on small photos: base64 is a third larger and lives in memory. |
| `presentationStyle` | `'pageSheet'` (default on iOS) or `'fullScreen'`. |

## What comes back

```ts
interface ImagePickerResponse {
  didCancel?: boolean
  errorCode?: 'camera_unavailable' | 'permission' | 'others'
  errorMessage?: string
  assets?: { uri: string; fileName?: string; fileSize?: number; type?: string; width: number; height: number; base64?: string }[]
}
```

`type` is the file's MIME type (`image/jpeg`, `image/png`, `image/webp`, …). `fileName` and
`fileSize` are there when the photo came from the library.

## Not available here

- `launchImageLibraryAsync` and `ImagePicker.MediaTypeOptions`: that is expo-image-picker's API.
- `status` and `requestPermission()`: v8 asks for the permission itself, in the phone's dialog.
- `assets[0].uri` on Android can be a `content://` uri. `Image` and upload libraries take it as is;
  code that opens it with a filesystem library does not.
