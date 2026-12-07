---
libs:
  "@nestjs/bullmq":
    version: "^11.0.5"
    source: "https://docs.nestjs.com/techniques/queues"
    fetched_at: "2026-12-05T12:43:32-03:00"
  bullmq:
    version: "^5.81.x"
    source: "https://docs.bullmq.io (guide/retrying-failing-jobs, guide/jobs/job-ids, patterns/stop-retrying-jobs)"
    fetched_at: "2026-12-05T12:43:32-03:00"
  "@aws-sdk/client-s3":
    version: "^3.x"
    source: "https://docs.aws.amazon.com/AmazonS3/latest/userguide/mpuoverview.html, qfacts.html"
    fetched_at: "2026-12-05T12:43:32-03:00"
  "@aws-sdk/s3-request-presigner":
    version: "^3.x"
    source: "https://docs.aws.amazon.com/AWSJavaScriptSDK/v3/latest/Package/-aws-sdk-s3-request-presigner/"
    fetched_at: "2026-12-05T12:43:32-03:00"
sources_mtime:
  docs/decisions/technical-decisions-phase-03-videos.md: "2026-12-05T14:00:18-03:00"
---

# phase-03-videos — Library References

Distilled docs for the libraries decided in this phase (TD-01, TD-02, TD-03). Re-fetch when the underlying TD changes.

> **Version revision (SI-03.4, 2026-12-05):** `@nestjs/bullmq@12` turned out to be ESM-only (NestJS 12 line) and fails to load under the project's CommonJS/ts-jest setup on NestJS 11. Pinned to `@nestjs/bullmq@11.0.5` (peer `@nestjs/core ^10 || ^11`, `bullmq ^3–^5`) + `bullmq@5.81.6`; every API documented below is identical in these versions (verified against the installed package). See TD-01 Revisions.

> **Source note:** the context7 MCP server is not configured in this repository's `.mcp.json` (only `postgres`), so docs were fetched directly from the official documentation sites listed in the frontmatter. Versions were checked with `npm view` on 2026-12-05: `@nestjs/bullmq@12.0.2` (peer: `@nestjs/common|core ^10 || ^11 || ^12`, `bullmq ^3–^6`), `bullmq@6.7.12`, `@aws-sdk/client-s3@3.1185.0`, `@aws-sdk/s3-request-presigner@3.1185.0`. The installed NestJS is 11.x — compatible with the `@nestjs/bullmq@12` peer range. **Discrepancy to watch:** the NestJS queues page does not pin a `@nestjs/bullmq` major; confirm the exported API (`BullModule`, `InjectQueue`, `Processor`, `WorkerHost`, `getQueueToken`) against the installed typings during SI implementation.

## @nestjs/bullmq + bullmq

**Maps to:** `phase-03-videos/TD-01` (A — BullMQ + Redis), `TD-05` (idempotent enqueue), `TD-06` (retries / unrecoverable failure).

**Install:** `npm install --save @nestjs/bullmq bullmq` (`ioredis` is a dependency of `bullmq`). Requires a running Redis.

### Shared connection (root)

```typescript
BullModule.forRootAsync({
  imports: [ConfigModule],
  inject: [queueConfig.KEY],
  useFactory: (cfg: ConfigType<typeof queueConfig>) => ({
    connection: { host: cfg.redisHost, port: cfg.redisPort },
  }),
});
```

`forRoot`/`forRootAsync` also accept `prefix`, `defaultJobOptions`. Named configurations (`configKey`) are not needed here (single Redis).

### Register + produce

```typescript
BullModule.registerQueue({ name: 'video-processing' });

constructor(@InjectQueue('video-processing') private readonly queue: Queue) {}

await this.queue.add('process-video', { videoId }, {
  jobId: `video-${videoId}`,            // custom id: dedup while the job exists
  attempts: 3,
  backoff: { type: 'exponential', delay: 5000 },
  removeOnComplete: true,
  removeOnFail: false,
});
```

- Queue name is also the injection token (`getQueueToken('video-processing')` in tests).
- `repeat` is no longer accepted in `add()` — use `upsertJobScheduler()` (not needed this phase).

### Job ids (deduplication)

- Adding a job whose `jobId` already exists in the queue is **ignored** (no duplicate).
- Custom ids **must not contain `:`** and **must not be integer-only** (`Error: Custom Id cannot be integers`) — prefix them (e.g. `video-<uuid>`).
- Jobs removed by `removeOnComplete`/`removeOnFail` no longer count as duplicates.

### Consume

```typescript
@Processor('video-processing')
export class VideoProcessingConsumer extends WorkerHost {
  async process(job: Job<{ videoId: string }>): Promise<void> {
    // switch on job.name if needed — no per-name @Process() in BullMQ
  }
}
```

- Register the consumer as a provider in the module that the **worker** entrypoint boots — not in the API module — so only the worker container consumes jobs.
- Worker events: `@OnWorkerEvent('failed')` inside the consumer; `job.attemptsMade` / `job.opts.attempts` tell whether the failure was the last attempt.
- Sandboxed processors (`processors: [path]`) lose DI — not used (TD-04 runs the consumer in its own container instead).

### Retries and terminal failure

- `attempts > 1` enables retries; without `backoff`, retries are immediate.
- `backoff: { type: 'exponential', delay }` → delay `2^(attemptsMade-1) × delay`; `fixed` keeps a constant delay (optional `jitter`).
- A job fails when the processor throws (must throw `Error` instances) or stalls beyond the max stalled count.
- `throw new UnrecoverableError(msg)` (`import { UnrecoverableError } from 'bullmq'`) moves the job to failed **without** further retries — used for invalid media (TD-06).

## @aws-sdk/client-s3 + @aws-sdk/s3-request-presigner

**Maps to:** `phase-03-videos/TD-02` (B — multipart presigned), `TD-03` (A — SDK v3, single bucket), `TD-08` (presigned GET), `TD-10` (dual endpoint).

### Client(s) for MinIO / S3

```typescript
const internal = new S3Client({
  region, endpoint: 'http://minio:9000', forcePathStyle: true,
  credentials: { accessKeyId, secretAccessKey },
});
const presign = new S3Client({ ...same, endpoint: publicEndpoint }); // signs client-facing URLs
```

SigV4 signs the `host` header: a presigned URL only works against the host of the client that signed it — hence a separate client configured with `S3_PUBLIC_ENDPOINT` (TD-10). `forcePathStyle: true` is required for MinIO.

### Multipart flow (limits from S3 docs)

| Item | Limit |
|------|-------|
| Max parts | 10,000 (part numbers 1–10,000) |
| Part size | 5 MiB – 5 GiB (last part may be smaller) |
| Single `PutObject` | ≤ 5 GB (hence multipart for 10 GB) |
| `ListParts` page | ≤ 1,000 parts per request |

1. `CreateMultipartUploadCommand({ Bucket, Key, ContentType })` → `UploadId`.
2. Presign one URL per part: `getSignedUrl(presign, new UploadPartCommand({ Bucket, Key, UploadId, PartNumber }), { expiresIn: 3600 })`.
3. Client `PUT`s each part and records the `ETag` response header (bucket CORS must expose `ETag`).
4. `CompleteMultipartUploadCommand({ Bucket, Key, UploadId, MultipartUpload: { Parts: [{ PartNumber, ETag }] } })` — parts concatenated in ascending part-number order; S3 docs: use the client-recorded list (not `ListParts`) for completion.
5. `ListPartsCommand` — resume support (which parts already landed). `AbortMultipartUploadCommand` frees parts immediately.
- Re-uploading the same part number overwrites the previous part.
- Parts are billed until complete/abort — MinIO auto-expires stale multipart uploads after `MINIO_API_STALE_UPLOADS_EXPIRY` (default 24h); in AWS use a lifecycle rule `AbortIncompleteMultipartUpload` (TD-11).

### Presigned GET (stream / download)

```typescript
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

await getSignedUrl(presign, new GetObjectCommand({ Bucket, Key }), { expiresIn: 3600 });
await getSignedUrl(presign, new GetObjectCommand({
  Bucket, Key, ResponseContentDisposition: 'attachment; filename="video.mp4"',
}), { expiresIn: 3600 });
```

- `expiresIn` in seconds (default 900, SigV4 max 604800).
- `Response*` overrides are part of the signed query string — the client cannot tamper with them.
- S3/MinIO serve `Range` requests on GET with `206 Partial Content` natively (progressive streaming).

### Server-side object I/O (worker)

- `PutObjectCommand({ Bucket, Key, Body, ContentType })` for the thumbnail (small JPEG buffer).
- `HeadObjectCommand` to read size/content type of the completed original.
- The worker hands ffprobe/ffmpeg an internally-signed GET URL (`internal` client) so FFmpeg reads with HTTP range requests instead of downloading 10 GB.
