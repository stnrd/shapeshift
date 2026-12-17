import type { SentImage } from '../../state';

const WIDTH = 150;

/**
 * A sent picture's size in points. Wide pictures keep their shape, up to 1.6:1; tall ones (phone
 * screenshots) up to 0.6:1. A fixed height, not `aspectRatio`: inside the message's entering
 * animation the native view kept its first frame, so the picture was drawn too small or not at
 * all while the layout kept its space.
 */
export function sentPictureSize(image: Pick<SentImage, 'width' | 'height'>): { width: number; height: number } {
  const ratio = image.width && image.height ? Math.min(Math.max(image.width / image.height, 0.6), 1.6) : 0.75;
  return { width: WIDTH, height: Math.round(WIDTH / ratio) };
}
