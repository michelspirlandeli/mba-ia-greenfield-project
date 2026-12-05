import { randomUUID } from 'crypto';
import { readFileSync } from 'fs';
import { Test, TestingModule } from '@nestjs/testing';
import { UnrecoverableError } from 'bullmq';
import { DataSource, Repository } from 'typeorm';
import { Channel } from '../channels/entities/channel.entity';
import { StorageModule } from '../storage/storage.module';
import { StorageService } from '../storage/storage.service';
import { cleanAllTables } from '../test/create-test-data-source';
import {
  createInvalidMediaFile,
  createSampleVideo,
} from '../test/video-fixtures';
import { videoTestInfrastructure } from '../test/videos-test-module';
import { User } from '../users/entities/user.entity';
import { Video } from '../videos/entities/video.entity';
import { VIDEO_STORAGE_KEYS, VideoStatus } from '../videos/videos.constants';
import { VideosModule } from '../videos/videos.module';
import { MediaService } from './media/media.service';
import { VideoProcessingService } from './video-processing.service';

describe('VideoProcessingService (integration — real DB, storage and FFmpeg)', () => {
  let module: TestingModule;
  let service: VideoProcessingService;
  let storage: StorageService;
  let dataSource: DataSource;
  let videoRepository: Repository<Video>;
  let channelId: string;
  const keys: string[] = [];

  beforeAll(async () => {
    module = await Test.createTestingModule({
      imports: [...videoTestInfrastructure(), VideosModule, StorageModule],
      providers: [MediaService, VideoProcessingService],
    }).compile();
    service = module.get(VideoProcessingService);
    storage = module.get(StorageService);
    dataSource = module.get(DataSource);
    videoRepository = dataSource.getRepository(Video);
  });

  afterAll(async () => {
    for (const key of keys) await storage.deleteObject(key);
    await cleanAllTables(dataSource);
    await module.close();
  });

  beforeEach(async () => {
    await cleanAllTables(dataSource);
    const user = await dataSource
      .getRepository(User)
      .save({ email: 'worker@example.com', password: 'hashed' });
    const channel = await dataSource
      .getRepository(Channel)
      .save({ name: 'worker', nickname: 'worker', user_id: user.id });
    channelId = channel.id;
  });

  async function processingVideoWith(filePath: string): Promise<Video> {
    const id = randomUUID();
    const storageKey = VIDEO_STORAGE_KEYS.original(id);
    await storage.putObject(storageKey, readFileSync(filePath), 'video/mp4');
    keys.push(storageKey, VIDEO_STORAGE_KEYS.thumbnail(id));
    return videoRepository.save({
      id,
      channel_id: channelId,
      slug: id.replace(/-/g, '').slice(0, 11),
      title: 'Clip',
      status: VideoStatus.PROCESSING,
      original_file_name: 'clip.mp4',
      content_type: 'video/mp4',
      size_bytes: readFileSync(filePath).length,
      storage_key: storageKey,
      upload_id: null,
    });
  }

  it('extracts duration/metadata, stores the thumbnail and marks the video ready', async () => {
    const video = await processingVideoWith(await createSampleVideo());

    await service.process(video.id, { attemptsMade: 0, maxAttempts: 3 });

    const row = await videoRepository.findOneByOrFail({ id: video.id });
    expect(row.status).toBe(VideoStatus.READY);
    expect(row.duration_seconds).toBeGreaterThan(1.9);
    expect(row.metadata).toMatchObject({ width: 320, height: 240 });
    expect(row.thumbnail_key).toBe(VIDEO_STORAGE_KEYS.thumbnail(video.id));
    await expect(
      storage.getObjectSize(row.thumbnail_key as string),
    ).resolves.toBeGreaterThan(0);
  });

  it('marks an invalid file as failed without retry', async () => {
    const video = await processingVideoWith(createInvalidMediaFile());

    await expect(
      service.process(video.id, { attemptsMade: 0, maxAttempts: 3 }),
    ).rejects.toBeInstanceOf(UnrecoverableError);

    const row = await videoRepository.findOneByOrFail({ id: video.id });
    expect(row.status).toBe(VideoStatus.FAILED);
    expect(row.failure_reason).toEqual(expect.any(String));
  });

  it('leaves an already-ready video untouched when the job is replayed', async () => {
    const video = await processingVideoWith(await createSampleVideo());
    await service.process(video.id, { attemptsMade: 0, maxAttempts: 3 });
    const before = await videoRepository.findOneByOrFail({ id: video.id });

    await service.process(video.id, { attemptsMade: 0, maxAttempts: 3 });

    const after = await videoRepository.findOneByOrFail({ id: video.id });
    expect(after.updated_at).toEqual(before.updated_at);
  });
});
