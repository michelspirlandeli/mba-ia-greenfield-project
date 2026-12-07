import { randomBytes } from 'crypto';
import { readFileSync } from 'fs';
import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types';
import { DataSource } from 'typeorm';
import { StorageService } from '../src/storage/storage.service';
import { cleanAllTables } from '../src/test/create-test-data-source';
import { createSampleVideo } from '../src/test/video-fixtures';
import { Video } from '../src/videos/entities/video.entity';
import { VideoWorkerModule } from '../src/video-worker/video-worker.module';
import { bodyOf } from './utils/response-body';
import { createLoggedUser, createTestApp, LoggedUser } from './utils/test-app';

interface InitiatedBody {
  id: string;
  slug: string;
  parts: { partNumber: number; url: string }[];
}

interface SessionBody {
  status: string;
  failureReason: string | null;
}

/**
 * Full pipeline with real infrastructure: API → storage (presigned multipart)
 * → queue (Redis) → worker (FFmpeg) → DB → streaming from storage.
 * The worker runs in-process on the test queue prefix, so the Compose
 * `video-worker` container never picks these jobs.
 */
describe('Video pipeline (e2e)', () => {
  let app: INestApplication<App>;
  let worker: TestingModule;
  let dataSource: DataSource;
  let user: LoggedUser;
  const createdKeys: string[] = [];

  beforeAll(async () => {
    app = await createTestApp();
    dataSource = app.get(DataSource);
    worker = await Test.createTestingModule({
      imports: [VideoWorkerModule],
    }).compile();
    await worker.init();
  });

  afterAll(async () => {
    const storage = app.get(StorageService);
    for (const key of createdKeys) await storage.deleteObject(key);
    await worker.close();
    await cleanAllTables(dataSource);
    await app.close();
  });

  beforeEach(async () => {
    await cleanAllTables(dataSource);
    user = await createLoggedUser(app, 'pipeline@example.com');
  });

  /** Upload a file exactly like a browser would: presigned PUT, then complete. */
  async function uploadAndComplete(
    file: Buffer,
    fileName: string,
  ): Promise<InitiatedBody> {
    const started = bodyOf<InitiatedBody>(
      await request(app.getHttpServer())
        .post('/videos')
        .set('Authorization', `Bearer ${user.accessToken}`)
        .send({
          title: 'Pipeline',
          fileName,
          fileSize: file.length,
          contentType: 'video/mp4',
        })
        .expect(201),
    );
    createdKeys.push(
      `videos/${started.id}/original`,
      `thumbnails/${started.id}.jpg`,
    );

    const put = await fetch(started.parts[0].url, {
      method: 'PUT',
      body: new Uint8Array(file),
    });
    expect(put.status).toBe(200);

    await request(app.getHttpServer())
      .post(`/videos/${started.id}/upload/complete`)
      .set('Authorization', `Bearer ${user.accessToken}`)
      .send({
        parts: [{ partNumber: 1, etag: put.headers.get('etag') as string }],
      })
      .expect(200);
    return started;
  }

  async function waitForFinalStatus(videoId: string): Promise<SessionBody> {
    const deadline = Date.now() + 60_000;
    for (;;) {
      const res = await request(app.getHttpServer())
        .get(`/videos/${videoId}/upload`)
        .set('Authorization', `Bearer ${user.accessToken}`)
        .expect(200);
      const session = bodyOf<SessionBody>(res);
      if (session.status === 'ready' || session.status === 'failed') {
        return session;
      }
      if (Date.now() > deadline) {
        throw new Error(`Video ${videoId} still ${session.status}`);
      }
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  }

  it('takes a real MP4 from draft to ready and makes it streamable', async () => {
    const file = readFileSync(await createSampleVideo());

    const started = await uploadAndComplete(file, 'sample.mp4');
    const session = await waitForFinalStatus(started.id);

    expect(session.status).toBe('ready');
    const row = await dataSource
      .getRepository(Video)
      .findOneByOrFail({ id: started.id });
    expect(row.duration_seconds).toBeGreaterThan(1.9);
    expect(row.metadata).toMatchObject({ width: 320, height: 240 });

    const meta = await request(app.getHttpServer())
      .get(`/videos/${started.slug}`)
      .expect(200);
    expect(bodyOf<{ durationSeconds: number }>(meta).durationSeconds).toBe(
      row.duration_seconds,
    );

    const stream = await request(app.getHttpServer())
      .get(`/videos/${started.slug}/stream`)
      .expect(302);
    const partial = await fetch(stream.headers.location, {
      headers: { Range: 'bytes=0-1023' },
    });
    expect(partial.status).toBe(206);

    const thumb = await request(app.getHttpServer())
      .get(`/videos/${started.slug}/thumbnail`)
      .expect(302);
    const jpeg = Buffer.from(
      await (await fetch(thumb.headers.location)).arrayBuffer(),
    );
    expect(jpeg.subarray(0, 2)).toEqual(Buffer.from([0xff, 0xd8]));
  });

  it('ends in failed with a reason when the uploaded bytes are not a video', async () => {
    const started = await uploadAndComplete(randomBytes(8192), 'fake.mp4');

    const session = await waitForFinalStatus(started.id);

    expect(session.status).toBe('failed');
    expect(session.failureReason).toEqual(expect.any(String));
    await request(app.getHttpServer())
      .get(`/videos/${started.slug}/stream`)
      .expect(404);
  });
});
