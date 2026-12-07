import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types';
import { DataSource } from 'typeorm';
import { cleanAllTables } from '../src/test/create-test-data-source';
import { Video } from '../src/videos/entities/video.entity';
import { VideoStatus } from '../src/videos/videos.constants';
import { bodyOf } from './utils/response-body';
import { createLoggedUser, createTestApp, LoggedUser } from './utils/test-app';

interface InitiatedBody {
  id: string;
  slug: string;
  status: string;
  partSize: number;
  partCount: number;
  parts: { partNumber: number; url: string }[];
  expiresIn: number;
}

interface SessionBody {
  status: string;
  uploadedParts: { partNumber: number; etag: string; size: number }[];
}

interface ErrorBody {
  error: string;
}

const TEN_GIB = 10737418240;

describe('Videos upload (e2e)', () => {
  let app: INestApplication<App>;
  let dataSource: DataSource;
  let owner: LoggedUser;
  let stranger: LoggedUser;

  beforeAll(async () => {
    app = await createTestApp();
    dataSource = app.get(DataSource);
  });

  afterAll(async () => {
    await cleanAllTables(dataSource);
    await app.close();
  });

  beforeEach(async () => {
    await cleanAllTables(dataSource);
    owner = await createLoggedUser(app, 'owner@example.com');
    stranger = await createLoggedUser(app, 'stranger@example.com');
  });

  function startUpload(
    user: LoggedUser,
    body: Record<string, unknown>,
  ): request.Test {
    return request(app.getHttpServer())
      .post('/videos')
      .set('Authorization', `Bearer ${user.accessToken}`)
      .send(body);
  }

  const validBody = {
    title: 'Trip',
    fileName: 'trip.mp4',
    fileSize: 2048,
    contentType: 'video/mp4',
  };

  describe('POST /videos', () => {
    it('pre-registers a 10 GiB video as draft and returns 103 presigned part URLs', async () => {
      const res = await startUpload(owner, {
        ...validBody,
        fileSize: TEN_GIB,
      }).expect(201);

      const body = bodyOf<InitiatedBody>(res);
      expect(body.status).toBe('draft');
      expect(body.slug).toMatch(/^[A-Za-z0-9_-]{11}$/);
      expect(body.partSize).toBe(104857600);
      expect(body.partCount).toBe(103);
      expect(body.parts).toHaveLength(103);
      expect(body.parts[102].partNumber).toBe(103);
      expect(body.expiresIn).toBe(3600);

      const row = await dataSource
        .getRepository(Video)
        .findOneByOrFail({ id: body.id });
      expect(row.status).toBe(VideoStatus.DRAFT);
      expect(row.upload_id).toEqual(expect.any(String));
    });

    it('gives every video a different unique URL', async () => {
      const a = bodyOf<InitiatedBody>(
        await startUpload(owner, validBody).expect(201),
      );
      const b = bodyOf<InitiatedBody>(
        await startUpload(owner, validBody).expect(201),
      );
      expect(a.slug).not.toBe(b.slug);
    });

    it('rejects files above 10 GiB', async () => {
      const res = await startUpload(owner, {
        ...validBody,
        fileSize: TEN_GIB + 1,
      }).expect(400);
      expect(bodyOf<ErrorBody>(res).error).toBe('VALIDATION_ERROR');
    });

    it('rejects non-video content types', async () => {
      const res = await startUpload(owner, {
        ...validBody,
        contentType: 'image/png',
      }).expect(400);
      expect(bodyOf<ErrorBody>(res).error).toBe('VALIDATION_ERROR');
    });

    it('requires authentication', async () => {
      await request(app.getHttpServer())
        .post('/videos')
        .send(validBody)
        .expect(401);
    });
  });

  describe('GET /videos/:id/upload', () => {
    it('lets the owner resume by listing the parts already stored', async () => {
      const started = bodyOf<InitiatedBody>(
        await startUpload(owner, validBody).expect(201),
      );
      const put = await fetch(started.parts[0].url, {
        method: 'PUT',
        body: new Uint8Array(2048),
      });
      expect(put.status).toBe(200);

      const res = await request(app.getHttpServer())
        .get(`/videos/${started.id}/upload`)
        .set('Authorization', `Bearer ${owner.accessToken}`)
        .expect(200);

      const body = bodyOf<SessionBody>(res);
      expect(body.status).toBe('draft');
      expect(body.uploadedParts).toEqual([
        { partNumber: 1, etag: put.headers.get('etag'), size: 2048 },
      ]);
    });

    it("returns 404 for another user's video", async () => {
      const started = bodyOf<InitiatedBody>(
        await startUpload(owner, validBody).expect(201),
      );

      const res = await request(app.getHttpServer())
        .get(`/videos/${started.id}/upload`)
        .set('Authorization', `Bearer ${stranger.accessToken}`)
        .expect(404);
      expect(bodyOf<ErrorBody>(res).error).toBe('VIDEO_NOT_FOUND');
    });

    it('rejects a malformed id', async () => {
      await request(app.getHttpServer())
        .get('/videos/not-a-uuid/upload')
        .set('Authorization', `Bearer ${owner.accessToken}`)
        .expect(400);
    });
  });

  describe('POST /videos/:id/upload/part-urls', () => {
    it('re-signs the requested parts', async () => {
      const started = bodyOf<InitiatedBody>(
        await startUpload(owner, validBody).expect(201),
      );

      const res = await request(app.getHttpServer())
        .post(`/videos/${started.id}/upload/part-urls`)
        .set('Authorization', `Bearer ${owner.accessToken}`)
        .send({ partNumbers: [1] })
        .expect(200);

      const body = bodyOf<{ parts: { partNumber: number }[] }>(res);
      expect(body.parts.map((p) => p.partNumber)).toEqual([1]);
    });

    it('returns 400 INVALID_PART_NUMBER beyond the part count', async () => {
      const started = bodyOf<InitiatedBody>(
        await startUpload(owner, validBody).expect(201),
      );

      const res = await request(app.getHttpServer())
        .post(`/videos/${started.id}/upload/part-urls`)
        .set('Authorization', `Bearer ${owner.accessToken}`)
        .send({ partNumbers: [2] })
        .expect(400);
      expect(bodyOf<ErrorBody>(res).error).toBe('INVALID_PART_NUMBER');
    });

    it('returns 409 VIDEO_NOT_IN_DRAFT after the upload left draft', async () => {
      const started = bodyOf<InitiatedBody>(
        await startUpload(owner, validBody).expect(201),
      );
      await dataSource.getRepository(Video).update(started.id, {
        status: VideoStatus.PROCESSING,
        upload_id: null,
      });

      const res = await request(app.getHttpServer())
        .post(`/videos/${started.id}/upload/part-urls`)
        .set('Authorization', `Bearer ${owner.accessToken}`)
        .send({ partNumbers: [1] })
        .expect(409);
      expect(bodyOf<ErrorBody>(res).error).toBe('VIDEO_NOT_IN_DRAFT');
    });

    it('validates the body', async () => {
      const started = bodyOf<InitiatedBody>(
        await startUpload(owner, validBody).expect(201),
      );

      await request(app.getHttpServer())
        .post(`/videos/${started.id}/upload/part-urls`)
        .set('Authorization', `Bearer ${owner.accessToken}`)
        .send({ partNumbers: [] })
        .expect(400);
    });
  });

  describe('POST /videos/:id/upload/complete', () => {
    async function uploadSinglePart(): Promise<{ id: string; etag: string }> {
      const started = bodyOf<InitiatedBody>(
        await startUpload(owner, validBody).expect(201),
      );
      const put = await fetch(started.parts[0].url, {
        method: 'PUT',
        body: new Uint8Array(2048),
      });
      expect(put.status).toBe(200);
      return { id: started.id, etag: put.headers.get('etag') as string };
    }

    function complete(id: string, parts: unknown): request.Test {
      return request(app.getHttpServer())
        .post(`/videos/${id}/upload/complete`)
        .set('Authorization', `Bearer ${owner.accessToken}`)
        .send({ parts });
    }

    it('completes the upload and moves the video to processing', async () => {
      const { id, etag } = await uploadSinglePart();

      const res = await complete(id, [{ partNumber: 1, etag }]).expect(200);

      expect(bodyOf<{ status: string }>(res).status).toBe('processing');
      const row = await dataSource.getRepository(Video).findOneByOrFail({ id });
      expect(row.status).toBe(VideoStatus.PROCESSING);
      expect(row.upload_id).toBeNull();
      expect(row.size_bytes).toBe(2048);
    });

    it('is idempotent while processing', async () => {
      const { id, etag } = await uploadSinglePart();
      await complete(id, [{ partNumber: 1, etag }]).expect(200);

      const res = await complete(id, [{ partNumber: 1, etag }]).expect(200);
      expect(bodyOf<{ status: string }>(res).status).toBe('processing');
    });

    it('returns 400 UPLOAD_INCOMPLETE for an ETag that does not match and keeps the draft', async () => {
      const { id } = await uploadSinglePart();

      const res = await complete(id, [
        { partNumber: 1, etag: '"00000000000000000000000000000000"' },
      ]).expect(400);

      expect(bodyOf<ErrorBody>(res).error).toBe('UPLOAD_INCOMPLETE');
      const row = await dataSource.getRepository(Video).findOneByOrFail({ id });
      expect(row.status).toBe(VideoStatus.DRAFT);
    });

    it('returns 409 VIDEO_NOT_IN_DRAFT for a video that already failed', async () => {
      const { id, etag } = await uploadSinglePart();
      await dataSource
        .getRepository(Video)
        .update(id, { status: VideoStatus.FAILED, upload_id: null });

      const res = await complete(id, [{ partNumber: 1, etag }]).expect(409);
      expect(bodyOf<ErrorBody>(res).error).toBe('VIDEO_NOT_IN_DRAFT');
    });

    it('validates the parts list', async () => {
      const { id } = await uploadSinglePart();

      await complete(id, [{ partNumber: 0, etag: '' }]).expect(400);
    });
  });
});
