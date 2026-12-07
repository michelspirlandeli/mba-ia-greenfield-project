import { Test, TestingModule } from '@nestjs/testing';
import { getQueueToken } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { DataSource, Repository } from 'typeorm';
import { Channel } from '../channels/entities/channel.entity';
import { StorageService } from '../storage/storage.service';
import { cleanAllTables } from '../test/create-test-data-source';
import { videoTestInfrastructure } from '../test/videos-test-module';
import { User } from '../users/entities/user.entity';
import {
  VIDEO_PROCESSING_QUEUE,
  processVideoJobId,
} from '../video-processing/video-processing.constants';
import { Video } from './entities/video.entity';
import { VideoStatus } from './videos.constants';
import { VideosModule } from './videos.module';
import { VideosService } from './videos.service';

describe('VideosService (integration — real DB + storage)', () => {
  let module: TestingModule;
  let service: VideosService;
  let storage: StorageService;
  let dataSource: DataSource;
  let videoRepository: Repository<Video>;
  let queue: Queue;
  let userId: string;
  let channelId: string;

  beforeAll(async () => {
    module = await Test.createTestingModule({
      imports: [...videoTestInfrastructure(), VideosModule],
    }).compile();
    service = module.get(VideosService);
    storage = module.get(StorageService);
    dataSource = module.get(DataSource);
    videoRepository = dataSource.getRepository(Video);
    queue = module.get<Queue>(getQueueToken(VIDEO_PROCESSING_QUEUE));
  });

  afterAll(async () => {
    await queue.obliterate({ force: true });
    await cleanAllTables(dataSource);
    await module.close();
  });

  beforeEach(async () => {
    await queue.obliterate({ force: true });
    await cleanAllTables(dataSource);
    const user = await dataSource
      .getRepository(User)
      .save({ email: 'uploader@example.com', password: 'hashed' });
    const channel = await dataSource
      .getRepository(Channel)
      .save({ name: 'uploader', nickname: 'uploader', user_id: user.id });
    userId = user.id;
    channelId = channel.id;
  });

  const dto = {
    title: 'Holiday',
    fileName: 'holiday.mp4',
    fileSize: 1024,
    contentType: 'video/mp4',
  };

  describe('initiateUpload', () => {
    it('persists a draft linked to the caller channel with an open multipart upload', async () => {
      const result = await service.initiateUpload(userId, dto);

      const row = await videoRepository.findOneByOrFail({ id: result.id });
      expect(row).toMatchObject({
        channel_id: channelId,
        slug: result.slug,
        status: VideoStatus.DRAFT,
        title: 'Holiday',
        size_bytes: 1024,
        storage_key: `videos/${result.id}/original`,
      });
      expect(row.upload_id).toEqual(expect.any(String));
      await expect(
        storage.listUploadedParts(row.storage_key, row.upload_id as string),
      ).resolves.toEqual([]);
    });
  });

  describe('getUploadSession', () => {
    it('reports parts already uploaded so the client can resume', async () => {
      const started = await service.initiateUpload(userId, dto);
      const put = await fetch(started.parts[0].url, {
        method: 'PUT',
        body: new Uint8Array(1024),
      });
      expect(put.status).toBe(200);

      const session = await service.getUploadSession(userId, started.id);

      expect(session.uploadedParts).toEqual([
        { partNumber: 1, etag: put.headers.get('etag'), size: 1024 },
      ]);
    });
  });

  describe('completeUpload', () => {
    it('assembles the stored part, moves the video to processing and enqueues the job', async () => {
      const started = await service.initiateUpload(userId, dto);
      const put = await fetch(started.parts[0].url, {
        method: 'PUT',
        body: new Uint8Array(1024),
      });

      const result = await service.completeUpload(userId, started.id, [
        { partNumber: 1, etag: put.headers.get('etag') as string },
      ]);

      expect(result.status).toBe(VideoStatus.PROCESSING);
      const row = await videoRepository.findOneByOrFail({ id: started.id });
      expect(row).toMatchObject({
        status: VideoStatus.PROCESSING,
        upload_id: null,
        size_bytes: 1024,
      });
      await expect(storage.getObjectSize(row.storage_key)).resolves.toBe(1024);
      const job = await queue.getJob(processVideoJobId(started.id));
      expect(job?.data).toEqual({ videoId: started.id });
      await storage.deleteObject(row.storage_key);
    });
  });

  describe('markReady / markFailed', () => {
    const result = {
      durationSeconds: 2,
      metadata: {
        width: 320,
        height: 240,
        videoCodec: 'h264',
        audioCodec: null,
        bitRate: null,
        frameRate: 25,
        formatName: 'mp4',
      },
      thumbnailKey: 'thumbnails/x.jpg',
    };

    it('applies the worker transitions only from processing', async () => {
      const started = await service.initiateUpload(userId, dto);
      await storage.abortMultipartUpload(
        `videos/${started.id}/original`,
        (await videoRepository.findOneByOrFail({ id: started.id }))
          .upload_id as string,
      );

      await expect(service.markReady(started.id, result)).resolves.toBe(false);
      await videoRepository.update(started.id, {
        status: VideoStatus.PROCESSING,
      });
      await expect(service.markReady(started.id, result)).resolves.toBe(true);
      await expect(service.markFailed(started.id, 'boom')).resolves.toBe(false);

      const row = await videoRepository.findOneByOrFail({ id: started.id });
      expect(row).toMatchObject({
        status: VideoStatus.READY,
        duration_seconds: 2,
        thumbnail_key: 'thumbnails/x.jpg',
      });
    });
  });
});
