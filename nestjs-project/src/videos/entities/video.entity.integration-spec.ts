import { randomUUID } from 'crypto';
import { DataSource, QueryFailedError, Repository } from 'typeorm';
import { RefreshToken } from '../../auth/entities/refresh-token.entity';
import { VerificationToken } from '../../auth/entities/verification-token.entity';
import { Channel } from '../../channels/entities/channel.entity';
import {
  cleanAllTables,
  createTestDataSource,
} from '../../test/create-test-data-source';
import { User } from '../../users/entities/user.entity';
import { MAX_VIDEO_SIZE, VideoStatus } from '../videos.constants';
import { Video } from './video.entity';

const ALL_ENTITIES = [User, Channel, RefreshToken, VerificationToken, Video];

describe('Video entity (integration)', () => {
  let dataSource: DataSource;
  let videoRepository: Repository<Video>;
  let channel: Channel;

  beforeAll(async () => {
    dataSource = createTestDataSource(ALL_ENTITIES);
    await dataSource.initialize();
    videoRepository = dataSource.getRepository(Video);
  });

  afterAll(async () => {
    await dataSource.destroy();
  });

  beforeEach(async () => {
    await cleanAllTables(dataSource);
    const user = await dataSource
      .getRepository(User)
      .save({ email: 'video_owner@example.com', password: 'hashed' });
    channel = await dataSource
      .getRepository(Channel)
      .save({ name: 'owner', nickname: 'owner', user_id: user.id });
  });

  function buildVideo(overrides: Partial<Video> = {}): Video {
    const id = randomUUID();
    return videoRepository.create({
      id,
      channel_id: channel.id,
      slug: randomUUID().replace(/-/g, '').slice(0, 11),
      title: 'My video',
      original_file_name: 'movie.mp4',
      content_type: 'video/mp4',
      size_bytes: 1024,
      storage_key: `videos/${id}/original`,
      upload_id: 'upload-id',
      ...overrides,
    });
  }

  it('defaults status to draft', async () => {
    const saved = await videoRepository.save(buildVideo());

    const reloaded = await videoRepository.findOneByOrFail({ id: saved.id });
    expect(reloaded.status).toBe(VideoStatus.DRAFT);
  });

  it('enforces a unique slug', async () => {
    await videoRepository.save(buildVideo({ slug: 'AAAAAAAAAAA' }));

    await expect(
      videoRepository.save(buildVideo({ slug: 'AAAAAAAAAAA' })),
    ).rejects.toBeInstanceOf(QueryFailedError);
  });

  it('enforces the channel foreign key', async () => {
    await expect(
      videoRepository.save(buildVideo({ channel_id: randomUUID() })),
    ).rejects.toBeInstanceOf(QueryFailedError);
  });

  it('reads a 10 GiB size back as a number', async () => {
    const saved = await videoRepository.save(
      buildVideo({ size_bytes: MAX_VIDEO_SIZE }),
    );

    const reloaded = await videoRepository.findOneByOrFail({ id: saved.id });
    expect(reloaded.size_bytes).toBe(MAX_VIDEO_SIZE);
    expect(typeof reloaded.size_bytes).toBe('number');
  });

  it('round-trips jsonb metadata and the channel relation', async () => {
    const metadata = {
      width: 320,
      height: 240,
      videoCodec: 'h264',
      audioCodec: 'aac',
      bitRate: 128000,
      frameRate: 25,
      formatName: 'mov,mp4,m4a,3gp,3g2,mj2',
    };
    const saved = await videoRepository.save(buildVideo({ metadata }));

    const reloaded = await videoRepository.findOneOrFail({
      where: { id: saved.id },
      relations: { channel: true },
    });
    expect(reloaded.metadata).toEqual(metadata);
    expect(reloaded.channel.nickname).toBe('owner');
  });
});
