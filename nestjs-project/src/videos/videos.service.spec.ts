import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { QueryFailedError } from 'typeorm';
import { ChannelsService } from '../channels/channels.service';
import { StorageService } from '../storage/storage.service';
import { Video } from './entities/video.entity';
import {
  InvalidPartNumberException,
  VideoNotFoundException,
  VideoNotInDraftException,
} from './exceptions/video.exceptions';
import { VideoStatus } from './videos.constants';
import { VideosService } from './videos.service';

type MockOf<T> = { [K in keyof T]: jest.Mock };

const USER_ID = 'user-1';
const VIDEO_ID = '11111111-1111-4111-8111-111111111111';

function slugCollision(): QueryFailedError {
  return Object.assign(new QueryFailedError('INSERT', [], new Error()), {
    code: '23505',
    detail: 'Key (slug)=(AAAAAAAAAAA) already exists.',
  });
}

function draftVideo(overrides: Partial<Video> = {}): Video {
  return Object.assign(new Video(), {
    id: VIDEO_ID,
    slug: 'AAAAAAAAAAA',
    status: VideoStatus.DRAFT,
    storage_key: `videos/${VIDEO_ID}/original`,
    upload_id: 'upload-1',
    size_bytes: 250 * 1024 * 1024,
    failure_reason: null,
    ...overrides,
  });
}

describe('VideosService', () => {
  let service: VideosService;
  let videoRepository: MockOf<
    Pick<import('typeorm').Repository<Video>, 'create' | 'save' | 'findOne'>
  >;
  let channelsService: MockOf<Pick<ChannelsService, 'findByUserId'>>;
  let storageService: MockOf<
    Pick<
      StorageService,
      | 'createMultipartUpload'
      | 'abortMultipartUpload'
      | 'presignUploadPart'
      | 'listUploadedParts'
    >
  >;

  beforeEach(async () => {
    videoRepository = {
      create: jest.fn((v: Partial<Video>) => Object.assign(new Video(), v)),
      save: jest.fn((v: Video) => Promise.resolve(v)),
      findOne: jest.fn(),
    };
    channelsService = {
      findByUserId: jest.fn().mockResolvedValue({ id: 'channel-1' }),
    };
    storageService = {
      createMultipartUpload: jest.fn().mockResolvedValue('upload-1'),
      abortMultipartUpload: jest.fn().mockResolvedValue(undefined),
      presignUploadPart: jest.fn((_k: string, _u: string, n: number) =>
        Promise.resolve(`https://storage/part-${n}`),
      ),
      listUploadedParts: jest.fn().mockResolvedValue([]),
    };

    const module = await Test.createTestingModule({
      providers: [
        VideosService,
        { provide: getRepositoryToken(Video), useValue: videoRepository },
        { provide: ChannelsService, useValue: channelsService },
        { provide: StorageService, useValue: storageService },
      ],
    }).compile();
    service = module.get(VideosService);
  });

  describe('initiateUpload', () => {
    const dto = {
      title: 'My video',
      fileName: 'movie.mp4',
      fileSize: 250 * 1024 * 1024,
      contentType: 'video/mp4',
    };

    it('creates a draft in the caller channel and signs every part', async () => {
      const result = await service.initiateUpload(USER_ID, dto);

      expect(channelsService.findByUserId).toHaveBeenCalledWith(USER_ID);
      expect(videoRepository.create).toHaveBeenCalledWith(
        expect.objectContaining({
          channel_id: 'channel-1',
          status: VideoStatus.DRAFT,
          upload_id: 'upload-1',
        }),
      );
      expect(result.status).toBe(VideoStatus.DRAFT);
      expect(result.partCount).toBe(3);
      expect(result.parts.map((p) => p.partNumber)).toEqual([1, 2, 3]);
    });

    it('regenerates the slug when it collides', async () => {
      videoRepository.save
        .mockRejectedValueOnce(slugCollision())
        .mockImplementationOnce((v: Video) => Promise.resolve(v));

      await service.initiateUpload(USER_ID, dto);

      expect(videoRepository.save).toHaveBeenCalledTimes(2);
      const calls = videoRepository.create.mock.calls as [Partial<Video>][];
      expect(calls[0][0].slug).not.toBe(calls[1][0].slug);
    });

    it('aborts the multipart upload when the row cannot be inserted', async () => {
      const failure = new Error('db down');
      videoRepository.save.mockRejectedValue(failure);

      await expect(service.initiateUpload(USER_ID, dto)).rejects.toBe(failure);
      expect(storageService.abortMultipartUpload).toHaveBeenCalledWith(
        expect.stringMatching(/^videos\/.+\/original$/),
        'upload-1',
      );
    });
  });

  describe('getUploadSession', () => {
    it('throws VideoNotFoundException for a video the caller does not own', async () => {
      videoRepository.findOne.mockResolvedValue(null);

      await expect(
        service.getUploadSession(USER_ID, VIDEO_ID),
      ).rejects.toBeInstanceOf(VideoNotFoundException);
    });

    it('lists stored parts only while the video is a draft', async () => {
      videoRepository.findOne.mockResolvedValue(
        draftVideo({ status: VideoStatus.PROCESSING, upload_id: null }),
      );

      const session = await service.getUploadSession(USER_ID, VIDEO_ID);

      expect(session.uploadedParts).toEqual([]);
      expect(storageService.listUploadedParts).not.toHaveBeenCalled();
    });
  });

  describe('signUploadParts', () => {
    it('throws VideoNotInDraftException once the upload is completed', async () => {
      videoRepository.findOne.mockResolvedValue(
        draftVideo({ status: VideoStatus.PROCESSING }),
      );

      await expect(
        service.signUploadParts(USER_ID, VIDEO_ID, [1]),
      ).rejects.toBeInstanceOf(VideoNotInDraftException);
    });

    it('throws InvalidPartNumberException beyond the part count', async () => {
      videoRepository.findOne.mockResolvedValue(draftVideo());

      await expect(
        service.signUploadParts(USER_ID, VIDEO_ID, [4]),
      ).rejects.toBeInstanceOf(InvalidPartNumberException);
    });

    it('signs only the requested parts', async () => {
      videoRepository.findOne.mockResolvedValue(draftVideo());

      const result = await service.signUploadParts(USER_ID, VIDEO_ID, [2, 3]);

      expect(result.parts).toEqual([
        { partNumber: 2, url: 'https://storage/part-2' },
        { partNumber: 3, url: 'https://storage/part-3' },
      ]);
    });
  });
});
