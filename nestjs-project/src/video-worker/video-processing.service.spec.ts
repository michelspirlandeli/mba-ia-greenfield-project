import { UnrecoverableError } from 'bullmq';
import { StorageService } from '../storage/storage.service';
import { Video } from '../videos/entities/video.entity';
import { VideoStatus } from '../videos/videos.constants';
import { VideosService } from '../videos/videos.service';
import { InvalidMediaError, MediaToolError } from './media/media.errors';
import { MediaService } from './media/media.service';
import { VideoProcessingService } from './video-processing.service';

type MockOf<T> = { [K in keyof T]: jest.Mock };

const VIDEO_ID = 'video-1';
const metadata = {
  width: 320,
  height: 240,
  videoCodec: 'h264',
  audioCodec: 'aac',
  bitRate: 1000,
  frameRate: 25,
  formatName: 'mp4',
};

describe('VideoProcessingService', () => {
  let videos: MockOf<
    Pick<VideosService, 'findById' | 'markReady' | 'markFailed'>
  >;
  let storage: MockOf<
    Pick<StorageService, 'presignInternalGetObject' | 'putObject'>
  >;
  let media: MockOf<Pick<MediaService, 'probe' | 'extractThumbnail'>>;
  let service: VideoProcessingService;

  const firstAttempt = { attemptsMade: 0, maxAttempts: 3 };
  const lastAttempt = { attemptsMade: 2, maxAttempts: 3 };

  beforeEach(() => {
    videos = {
      findById: jest.fn().mockResolvedValue(
        Object.assign(new Video(), {
          id: VIDEO_ID,
          status: VideoStatus.PROCESSING,
          storage_key: `videos/${VIDEO_ID}/original`,
        }),
      ),
      markReady: jest.fn().mockResolvedValue(true),
      markFailed: jest.fn().mockResolvedValue(true),
    };
    storage = {
      presignInternalGetObject: jest
        .fn()
        .mockResolvedValue('http://minio/signed'),
      putObject: jest.fn().mockResolvedValue(undefined),
    };
    media = {
      probe: jest.fn().mockResolvedValue({
        durationSeconds: 4,
        hasVideoStream: true,
        metadata,
      }),
      extractThumbnail: jest.fn().mockResolvedValue(Buffer.from([0xff, 0xd8])),
    };
    service = new VideoProcessingService(
      videos as unknown as VideosService,
      storage as unknown as StorageService,
      media as unknown as MediaService,
    );
  });

  it('stores the thumbnail and marks the video ready with duration and metadata', async () => {
    await service.process(VIDEO_ID, firstAttempt);

    expect(media.extractThumbnail).toHaveBeenCalledWith(
      'http://minio/signed',
      1,
    );
    expect(storage.putObject).toHaveBeenCalledWith(
      `thumbnails/${VIDEO_ID}.jpg`,
      Buffer.from([0xff, 0xd8]),
      'image/jpeg',
    );
    expect(videos.markReady).toHaveBeenCalledWith(VIDEO_ID, {
      durationSeconds: 4,
      metadata,
      thumbnailKey: `thumbnails/${VIDEO_ID}.jpg`,
    });
  });

  it.each([null, VideoStatus.READY])(
    'skips a job whose video is %s (idempotent consumer)',
    async (status) => {
      videos.findById.mockResolvedValue(
        status ? Object.assign(new Video(), { status }) : null,
      );

      await service.process(VIDEO_ID, firstAttempt);

      expect(media.probe).not.toHaveBeenCalled();
      expect(videos.markReady).not.toHaveBeenCalled();
    },
  );

  it('fails invalid media immediately with an UnrecoverableError', async () => {
    media.probe.mockRejectedValue(new InvalidMediaError());

    await expect(
      service.process(VIDEO_ID, firstAttempt),
    ).rejects.toBeInstanceOf(UnrecoverableError);
    expect(videos.markFailed).toHaveBeenCalledWith(
      VIDEO_ID,
      'Invalid or unsupported video file',
    );
  });

  it('rethrows a transient error without failing the video before the last attempt', async () => {
    const error = new MediaToolError('ffprobe timed out');
    media.probe.mockRejectedValue(error);

    await expect(service.process(VIDEO_ID, firstAttempt)).rejects.toBe(error);
    expect(videos.markFailed).not.toHaveBeenCalled();
  });

  it('marks the video failed on the last attempt and rethrows', async () => {
    const error = new MediaToolError('ffprobe timed out');
    media.probe.mockRejectedValue(error);

    await expect(service.process(VIDEO_ID, lastAttempt)).rejects.toBe(error);
    expect(videos.markFailed).toHaveBeenCalledWith(
      VIDEO_ID,
      'ffprobe timed out',
    );
  });
});
