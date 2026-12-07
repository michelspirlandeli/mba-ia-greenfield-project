import {
  createInvalidMediaFile,
  createSampleVideo,
  SAMPLE_VIDEO,
} from '../../test/video-fixtures';
import { InvalidMediaError } from './media.errors';
import { MediaService } from './media.service';

describe('MediaService (integration — real ffprobe/ffmpeg)', () => {
  const media = new MediaService();
  let sample: string;

  beforeAll(async () => {
    sample = await createSampleVideo();
  });

  it('extracts duration and technical metadata', async () => {
    const result = await media.probe(sample);

    expect(result.durationSeconds).toBeGreaterThanOrEqual(1.9);
    expect(result.durationSeconds).toBeLessThanOrEqual(2.1);
    expect(result.metadata).toMatchObject({
      width: SAMPLE_VIDEO.width,
      height: SAMPLE_VIDEO.height,
      videoCodec: 'h264',
      audioCodec: 'aac',
      frameRate: 25,
    });
  });

  it('extracts a JPEG frame', async () => {
    const jpeg = await media.extractThumbnail(sample, 1);

    expect(jpeg.length).toBeGreaterThan(0);
    expect(jpeg.subarray(0, 2)).toEqual(Buffer.from([0xff, 0xd8]));
  });

  it('rejects a file that is not a video', async () => {
    await expect(media.probe(createInvalidMediaFile())).rejects.toBeInstanceOf(
      InvalidMediaError,
    );
  });
});
