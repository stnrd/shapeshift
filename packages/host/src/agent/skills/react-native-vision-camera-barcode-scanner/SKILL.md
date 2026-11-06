---
name: react-native-vision-camera-barcode-scanner
description: How to scan barcodes and QR codes in a plugin with react-native-vision-camera-barcode-scanner v5, the version in this Studio. Load this before you import react-native-vision-camera-barcode-scanner, and load the react-native-vision-camera skill too.
---

# Barcode and QR scanning (react-native-vision-camera-barcode-scanner v5)

This works together with VisionCamera v5: load the `react-native-vision-camera` skill as well
(permission, `isActive`, sizing). There is **no** `useCodeScanner` and no `codeScanner` prop
(that was v4). The scanner is an **output** you pass to `<Camera outputs={[...]}>`.

## Scanning

```tsx
import { useEffect, useRef } from 'react'
import { Text } from 'react-native'
import { Camera, useCameraDevice, useCameraPermission } from 'react-native-vision-camera'
import { useBarcodeScannerOutput, type Barcode, type TargetBarcodeFormat } from 'react-native-vision-camera-barcode-scanner'

const FORMATS: TargetBarcodeFormat[] = ['qr-code', 'ean-13', 'ean-8', 'upc-a', 'code-128'] // module level, not inline

function Scan({ onCode }: { onCode: (value: string) => void }) {
  const { hasPermission, canRequestPermission, requestPermission } = useCameraPermission()
  const device = useCameraDevice('back')
  const last = useRef<string | undefined>(undefined)
  useEffect(() => { if (!hasPermission && canRequestPermission) requestPermission() }, [hasPermission, canRequestPermission])

  const scanner = useBarcodeScannerOutput({
    barcodeFormats: FORMATS,
    onBarcodeScanned: (codes: Barcode[]) => {
      const value = codes[0]?.rawValue
      if (!value || value === last.current) return // fires many times a second while a code is in view
      last.current = value
      onCode(value)
    },
    onError: (e) => console.warn(e),
  })

  if (!hasPermission) return <Text>Camera access is off. Allow it in Settings.</Text>
  if (!device) return <Text>Starting the camera…</Text>
  return <Camera style={{ flex: 1 }} isActive device={device} outputs={[scanner]} />
}
```

## What a scan gives you

Each `Barcode` has:

- `rawValue`: the text in the code (`string | undefined`)
- `displayValue`: a readable form, if any
- `format`: `'qr-code' | 'ean-13' | 'ean-8' | 'upc-a' | 'upc-e' | 'code-128' | 'code-39' | 'code-93' | 'codabar' | 'itf' | 'data-matrix' | 'pdf-417' | 'aztec' | 'unknown'`
- `valueType`: what the value is (e.g. a URL, a product, plain text)

`barcodeFormats` takes those formats (not `'unknown'`) or `['all-formats']`. Fewer formats scan
faster and give fewer false reads: products are `ean-13`, `ean-8`, `upc-a`, `upc-e`.

Allow scanning again (e.g. a "Scan another" button) by clearing the ref:
`last.current = undefined`.
