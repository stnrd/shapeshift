// Picking an image for a chat message (a mockup, a screenshot) from the photo library or the
// camera, through react-native-image-picker. The picker scales it down to IMAGE_MAX_SIDE and
// re-encodes it, which also drops the photo's metadata (such as where it was taken).
//
// The library needs no permission (iOS PHPicker, Android Photo Picker). The camera does: iOS asks
// by itself (NSCameraUsageDescription); Android asks here, because the app declares CAMERA.
import { PermissionsAndroid, Platform } from 'react-native';
import { launchCamera, launchImageLibrary, type ImagePickerResponse } from 'react-native-image-picker';
import { IMAGE_MAX_SIDE } from '@shapeshift/runtime';
import type { PickedImage } from '../state/store';

export type PickSource = 'library' | 'camera';
export type PickResult = { images: PickedImage[] } | { problem: 'permission' | 'no-camera' | 'failed'; message?: string };

let n = 0;
/** A new id for an image in the next message. */
export const newImageId = () => `img-${Date.now().toString(36)}-${++n}`;

export async function pickImages(source: PickSource, max: number): Promise<PickResult> {
  const options = {
    mediaType: 'photo' as const,
    maxWidth: IMAGE_MAX_SIDE,
    maxHeight: IMAGE_MAX_SIDE,
    quality: 0.8 as const,
    includeBase64: true,
  };
  let r: ImagePickerResponse;
  try {
    if (source === 'camera') {
      if (Platform.OS === 'android') {
        const granted = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.CAMERA);
        if (granted !== PermissionsAndroid.RESULTS.GRANTED) return { problem: 'permission' };
      }
      r = await launchCamera({ ...options, saveToPhotos: false });
    } else {
      r = await launchImageLibrary({ ...options, selectionLimit: max });
    }
  } catch (e) {
    return { problem: 'failed', message: String((e as Error)?.message ?? e) };
  }
  if (r.didCancel) return { images: [] };
  if (r.errorCode === 'permission') return { problem: 'permission' };
  if (r.errorCode === 'camera_unavailable') return { problem: 'no-camera' };
  if (r.errorCode) return { problem: 'failed', ...(r.errorMessage ? { message: r.errorMessage } : {}) };
  const images = (r.assets ?? [])
    .filter((a) => a.uri && a.base64)
    .slice(0, max)
    .map((a) => ({ id: newImageId(), uri: a.uri!, base64: a.base64!, mime: a.type ?? 'image/jpeg', width: a.width ?? 0, height: a.height ?? 0 }));
  return { images };
}
