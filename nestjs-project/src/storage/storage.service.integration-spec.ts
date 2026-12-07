import { randomUUID } from 'crypto';
import { Test, TestingModule } from '@nestjs/testing';
import { ConfigModule } from '@nestjs/config';
import storageConfig from '../config/storage.config';
import { StorageModule } from './storage.module';
import { StorageService } from './storage.service';
import { StorageUploadRejectedError } from './storage.errors';

const MIB = 1024 * 1024;

async function putPart(url: string, body: Buffer): Promise<string> {
  const res = await fetch(url, { method: 'PUT', body: new Uint8Array(body) });
  expect(res.status).toBe(200);
  const etag = res.headers.get('etag');
  expect(etag).toBeTruthy();
  return etag as string;
}

describe('StorageService (integration — real S3-compatible storage)', () => {
  let module: TestingModule;
  let storage: StorageService;
  const createdKeys: string[] = [];

  const newKey = (suffix: string): string => {
    const key = `test/${randomUUID()}/${suffix}`;
    createdKeys.push(key);
    return key;
  };

  beforeAll(async () => {
    module = await Test.createTestingModule({
      imports: [ConfigModule.forRoot({ load: [storageConfig] }), StorageModule],
    }).compile();
    storage = module.get(StorageService);
  });

  afterAll(async () => {
    for (const key of createdKeys) {
      await storage.deleteObject(key);
    }
    await module.close();
  });

  it('assembles a 2-part upload sent directly to storage via presigned URLs', async () => {
    const key = newKey('original');
    const uploadId = await storage.createMultipartUpload(key, 'video/mp4');
    const part1 = Buffer.alloc(5 * MIB, 1);
    const part2 = Buffer.alloc(1024, 2);

    const etag1 = await putPart(
      await storage.presignUploadPart(key, uploadId, 1),
      part1,
    );
    const listed = await storage.listUploadedParts(key, uploadId);
    expect(listed).toEqual([
      { partNumber: 1, etag: etag1, size: part1.length },
    ]);

    const etag2 = await putPart(
      await storage.presignUploadPart(key, uploadId, 2),
      part2,
    );
    await storage.completeMultipartUpload(key, uploadId, [
      { partNumber: 2, etag: etag2 },
      { partNumber: 1, etag: etag1 },
    ]);

    expect(await storage.getObjectSize(key)).toBe(part1.length + part2.length);
  });

  it('signs client-facing URLs with the public endpoint', async () => {
    const key = newKey('original');
    const uploadId = await storage.createMultipartUpload(key, 'video/mp4');
    const url = await storage.presignUploadPart(key, uploadId, 1);
    expect(url.startsWith(process.env.S3_PUBLIC_ENDPOINT as string)).toBe(true);
    await storage.abortMultipartUpload(key, uploadId);
  });

  it('rejects completion with an ETag that does not match the uploaded part', async () => {
    const key = newKey('original');
    const uploadId = await storage.createMultipartUpload(key, 'video/mp4');
    await putPart(
      await storage.presignUploadPart(key, uploadId, 1),
      Buffer.from('tiny'),
    );

    await expect(
      storage.completeMultipartUpload(key, uploadId, [
        { partNumber: 1, etag: '"00000000000000000000000000000000"' },
      ]),
    ).rejects.toBeInstanceOf(StorageUploadRejectedError);
    await storage.abortMultipartUpload(key, uploadId);
  });

  it('serves byte ranges (206) through the presigned GET URL', async () => {
    const key = newKey('original');
    await storage.putObject(key, Buffer.from('0123456789abcdef'), 'video/mp4');

    const res = await fetch(await storage.presignGetObject(key), {
      headers: { Range: 'bytes=0-9' },
    });

    expect(res.status).toBe(206);
    expect(res.headers.get('content-range')).toBe('bytes 0-9/16');
    expect(await res.text()).toBe('0123456789');
  });

  it('forces a download with the given file name', async () => {
    const key = newKey('original');
    await storage.putObject(key, Buffer.from('data'), 'video/mp4');

    const res = await fetch(
      await storage.presignGetObject(key, { downloadFileName: 'my video.mp4' }),
    );

    expect(res.status).toBe(200);
    expect(res.headers.get('content-disposition')).toBe(
      'attachment; filename="my video.mp4"',
    );
  });

  it('writes objects server-side and reads them through the internal URL', async () => {
    const key = newKey('thumb.jpg');
    await storage.putObject(key, Buffer.from([0xff, 0xd8, 0xff]), 'image/jpeg');

    const res = await fetch(await storage.presignInternalGetObject(key));

    expect(res.headers.get('content-type')).toBe('image/jpeg');
    expect(Buffer.from(await res.arrayBuffer())).toEqual(
      Buffer.from([0xff, 0xd8, 0xff]),
    );
  });
});
