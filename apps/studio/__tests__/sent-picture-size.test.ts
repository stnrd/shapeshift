import { sentPictureSize } from '../../../packages/host/studio-seed/plugins/@studio/sheet/sent-picture-size';

describe('sentPictureSize', () => {
  it('gives a fixed width and height, never a bare aspect ratio', () => {
    expect(sentPictureSize({ width: 300, height: 200 })).toEqual({ width: 150, height: 100 });
  });

  it('caps tall screenshots at 0.6:1 and wide pictures at 1.6:1', () => {
    expect(sentPictureSize({ width: 1179, height: 2556 })).toEqual({ width: 150, height: 250 });
    expect(sentPictureSize({ width: 4000, height: 1000 })).toEqual({ width: 150, height: 94 });
  });

  it('uses 3:4 when the size is unknown (the placeholder after a restart)', () => {
    expect(sentPictureSize({})).toEqual({ width: 150, height: 200 });
    expect(sentPictureSize({ width: 0, height: 0 })).toEqual({ width: 150, height: 200 });
  });
});
