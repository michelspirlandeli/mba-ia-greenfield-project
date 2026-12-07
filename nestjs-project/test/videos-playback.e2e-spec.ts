import { randomUUID } from 'crypto';
import { readFileSync } from 'fs';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types';
import { DataSource } from 'typeorm';
import { ChannelsService } from '../src/channels/channels.service';
import { StorageService } from '../src/storage/storage.service';
import { cleanAllTables } from '../src/test/create-test-data-source';
import { createSampleVideo } from '../src/test/video-fixtures';
import { Video } from '../src/videos/entities/video.entity';
import {
  VIDEO_STORAGE_KEYS,
  VideoStatus,
} from '../src/videos/videos.constants';
import { bodyOf } from './utils/response-body';
import { createLoggedUser, createTestApp } from './utils/test-app';

interface PublicVideoBody {
  slug: string;
  title: string;
  status: string;
  durationSeconds: number;
  sizeBytes: number;
  metadata: { width: number; height: number };
  channel: { nickname: string; name: string };
}

describe('Videos playback (e2e)', () => {
  let app: INestApplication<App>;
  let dataSource: DataSource;
  let storage: StorageService;
  let sample: Buffer;
  const keys: string[] = [];

  beforeAll(async () => {
    app = await createTestApp();
    dataSource = app.get(DataSource);
    storage = app.get(StorageService);
    sample = readFileSync(await createSampleVideo());
  });

  afterAll(async () => {
    for (const key of keys) await storage.deleteObject(key);
    await cleanAllTables(dataSource);
    await app.close();
  });

  beforeEach(async () => {
    await cleanAllTables(dataSource);
  });

  /** A processed video whose original and thumbnail really exist in storage. */
  async function seedVideo(status: VideoStatus): Promise<Video> {
    const { userId } = await createLoggedUser(app, 'creator@example.com');
    const channel = await app.get(ChannelsService).findByUserId(userId);
    const id = randomUUID();
    const storageKey = VIDEO_STORAGE_KEYS.original(id);
    const thumbnailKey = VIDEO_STORAGE_KEYS.thumbnail(id);
    await storage.putObject(storageKey, sample, 'video/mp4');
    await storage.putObject(
      thumbnailKey,
      Buffer.from([0xff, 0xd8, 0xff, 0xd9]),
      'image/jpeg',
    );
    keys.push(storageKey, thumbnailKey);

    return dataSource.getRepository(Video).save({
      id,
      channel_id: channel!.id,
      slug: id.replace(/-/g, '').slice(0, 11),
      title: 'Sunset',
      status,
      original_file_name: 'sunset clip.mp4',
      content_type: 'video/mp4',
      size_bytes: sample.length,
      storage_key: storageKey,
      upload_id: null,
      thumbnail_key: thumbnailKey,
      duration_seconds: 2,
      metadata: {
        width: 320,
        height: 240,
        videoCodec: 'h264',
        audioCodec: 'aac',
        bitRate: null,
        frameRate: 25,
        formatName: 'mov,mp4,m4a,3gp,3g2,mj2',
      },
    });
  }

  it('serves public metadata of a ready video to anonymous users', async () => {
    const video = await seedVideo(VideoStatus.READY);

    const res = await request(app.getHttpServer())
      .get(`/videos/${video.slug}`)
      .expect(200);

    const body = bodyOf<PublicVideoBody>(res);
    expect(body).toMatchObject({
      slug: video.slug,
      title: 'Sunset',
      status: 'ready',
      durationSeconds: 2,
      sizeBytes: sample.length,
      metadata: { width: 320, height: 240 },
      channel: { nickname: 'creator' },
    });
  });

  it('streams via redirect to storage, which answers Range with 206', async () => {
    const video = await seedVideo(VideoStatus.READY);

    const res = await request(app.getHttpServer())
      .get(`/videos/${video.slug}/stream`)
      .expect(302);
    expect(res.headers['cache-control']).toBe('no-store');

    const partial = await fetch(res.headers.location, {
      headers: { Range: 'bytes=0-99' },
    });
    expect(partial.status).toBe(206);
    expect(partial.headers.get('content-range')).toBe(
      `bytes 0-99/${sample.length}`,
    );
    expect((await partial.arrayBuffer()).byteLength).toBe(100);
  });

  it('downloads with an attachment disposition and the original name', async () => {
    const video = await seedVideo(VideoStatus.READY);

    const res = await request(app.getHttpServer())
      .get(`/videos/${video.slug}/download`)
      .expect(302);

    const file = await fetch(res.headers.location);
    expect(file.status).toBe(200);
    expect(file.headers.get('content-disposition')).toBe(
      'attachment; filename="sunset clip.mp4"',
    );
    expect((await file.arrayBuffer()).byteLength).toBe(sample.length);
  });

  it('redirects to the JPEG thumbnail', async () => {
    const video = await seedVideo(VideoStatus.READY);

    const res = await request(app.getHttpServer())
      .get(`/videos/${video.slug}/thumbnail`)
      .expect(302);

    const image = await fetch(res.headers.location);
    expect(image.headers.get('content-type')).toBe('image/jpeg');
  });

  it.each([VideoStatus.DRAFT, VideoStatus.PROCESSING, VideoStatus.FAILED])(
    'hides a %s video from every public route',
    async (status) => {
      const video = await seedVideo(status);

      for (const path of ['', '/stream', '/download', '/thumbnail']) {
        const res = await request(app.getHttpServer())
          .get(`/videos/${video.slug}${path}`)
          .expect(404);
        expect(bodyOf<{ error: string }>(res).error).toBe('VIDEO_NOT_FOUND');
      }
    },
  );

  it('returns 404 for an unknown or malformed slug', async () => {
    await request(app.getHttpServer()).get('/videos/AAAAAAAAAAA').expect(404);
    await request(app.getHttpServer()).get('/videos/bad').expect(404);
  });
});
