// The image picker is the kernel's, not a plugin's: the chrome asks for images through
// ctx.studio.pickImages (the package is scope: "studio" in packages/target-react-native/src/native.ts).
import { launchCamera, launchImageLibrary } from 'react-native-image-picker';
import { IMAGE_MAX_SIDE } from '@shapeshift/runtime';
import { pickImages } from '../src/platform/images';

const asset = (n: number) => ({ uri: `file:///p${n}.jpg`, base64: `AAA${n}`, type: 'image/jpeg', width: 1200, height: 800 });

beforeEach(() => jest.clearAllMocks());

it('picks from the library, scaled down and re-encoded so metadata cannot come along', async () => {
  (launchImageLibrary as jest.Mock).mockResolvedValueOnce({ assets: [asset(1)] });
  const r = await pickImages('library', 3);
  expect(launchImageLibrary).toHaveBeenCalledWith(expect.objectContaining({ mediaType: 'photo', maxWidth: IMAGE_MAX_SIDE, maxHeight: IMAGE_MAX_SIDE, includeBase64: true, selectionLimit: 3 }));
  expect(r).toEqual({ images: [expect.objectContaining({ uri: 'file:///p1.jpg', base64: 'AAA1', mime: 'image/jpeg', width: 1200, height: 800 })] });
});

it('takes a photo with the camera, and never saves it to the photo library', async () => {
  (launchCamera as jest.Mock).mockResolvedValueOnce({ assets: [asset(2)] });
  const r = await pickImages('camera', 1);
  expect(launchCamera).toHaveBeenCalledWith(expect.objectContaining({ saveToPhotos: false, includeBase64: true }));
  expect(r).toEqual({ images: [expect.objectContaining({ uri: 'file:///p2.jpg' })] });
});

it('says which problem it hit instead of throwing', async () => {
  (launchCamera as jest.Mock).mockResolvedValueOnce({ errorCode: 'camera_unavailable' });
  expect(await pickImages('camera', 1)).toEqual({ problem: 'no-camera' });

  (launchImageLibrary as jest.Mock).mockResolvedValueOnce({ errorCode: 'permission' });
  expect(await pickImages('library', 1)).toEqual({ problem: 'permission' });

  (launchImageLibrary as jest.Mock).mockRejectedValueOnce(new Error('boom'));
  expect(await pickImages('library', 1)).toEqual({ problem: 'failed', message: 'boom' });

  (launchImageLibrary as jest.Mock).mockResolvedValueOnce({ didCancel: true });
  expect(await pickImages('library', 1)).toEqual({ images: [] });
});
