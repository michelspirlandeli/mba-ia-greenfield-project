/**
 * Runs after `dotenv/config` in every Jest process (unit/integration and e2e).
 *
 * - Tests run inside the `nestjs-api` container, where the browser-facing
 *   storage host (`localhost:9000`) is not reachable: presigned URLs are
 *   signed for the internal Compose host instead (phase-03-videos/TD-10).
 * - Tests use their own BullMQ prefix so the real `video-worker` container
 *   never consumes jobs enqueued by tests (TD-10 revision).
 */
process.env.S3_PUBLIC_ENDPOINT = process.env.S3_ENDPOINT ?? 'http://minio:9000';
process.env.QUEUE_PREFIX = 'streamtube-test';
