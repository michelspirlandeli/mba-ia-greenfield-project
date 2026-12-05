import { Test, TestingModule } from '@nestjs/testing';
import { DataSource, Repository } from 'typeorm';
import { Channel } from '../channels/entities/channel.entity';
import { StorageService } from '../storage/storage.service';
import { cleanAllTables } from '../test/create-test-data-source';
import { videoTestInfrastructure } from '../test/videos-test-module';
import { User } from '../users/entities/user.entity';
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
  });

  afterAll(async () => {
    await cleanAllTables(dataSource);
    await module.close();
  });

  beforeEach(async () => {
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
});
