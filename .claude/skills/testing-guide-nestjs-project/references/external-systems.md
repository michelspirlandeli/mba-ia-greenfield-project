> Part of the `testing-guide-nestjs-project` skill (see `../SKILL.md`).

# External System Strategies

How each external system is handled in tests. These strategies were confirmed with the team.

---

## PostgreSQL — Real (Docker)

**Strategy:** Real database via the Docker `db` service (already in `compose.yaml`).

**Connection config for tests:**
```typescript
{
  type: 'postgres',
  host: process.env.DB_HOST ?? 'localhost',
  port: Number(process.env.DB_PORT ?? 5432),
  username: process.env.DB_USERNAME ?? 'streamtube',
  password: process.env.DB_PASSWORD ?? 'streamtube',
  database: process.env.DB_DATABASE ?? 'streamtube',
  synchronize: true, // auto-create tables in test setup
}
```

**Test isolation:**
- Use `dataSource.query('DELETE FROM "table_name"')` to clean tables between tests
- Do NOT use `repository.delete({})` — throws `Empty criteria(s) are not allowed`
- Alternative: `repository.clear()` (truncates the table)
- For complex foreign key chains, delete in reverse dependency order or use `TRUNCATE ... CASCADE`
- Use `beforeEach` for cleanup to ensure each test starts with a clean state

**Entity setup:**
- Use `synchronize: true` in test DataSource to auto-create tables from entities
- For integration tests, import only the entities needed by the test — not all entities
- For E2E tests, import `AppModule` which includes all entities via their domain modules

---

## Object Storage — Real S3-compatible service (Docker)

**Strategy:** Real S3-compatible storage via the Compose `minio` service (community MinIO fork, same S3 API as AWS S3 in production). Decided in phase 03 (`phase-03-videos/TD-03`, `TD-10`; resolution of validation IC-1) — a filesystem adapter cannot exercise multipart presigning, `Range` GETs or `CompleteMultipartUpload`, which are the contracts the videos module depends on.

**Setup:**
- `StorageService` (`src/storage/storage.service.ts`) talks to `S3_ENDPOINT` (`http://minio:9000`) and signs client-facing URLs with `S3_PUBLIC_ENDPOINT`.
- `src/test/setup-env.ts` (Jest `setupFiles`) overrides `S3_PUBLIC_ENDPOINT` with `S3_ENDPOINT`, because tests run inside the `nestjs-api` container where `localhost:9000` is not the storage.
- The bucket (`S3_BUCKET`) is created by the one-shot `minio-init` service.

**Test isolation:**
- Use unique keys per test (e.g., `test/<randomUUID>/...`) and delete them in `afterEach`/`afterAll` via `StorageService.deleteObject`.
- Exercise presigned URLs for real with `fetch` (`PUT` parts, `GET` with `Range`) — the client side of the contract.

---

## Message Queue — BullMQ + Redis (Docker)

**Strategy:** Real Redis via the Compose `redis` service, BullMQ through `@nestjs/bullmq` (`phase-03-videos/TD-01`).

**Isolation from the running worker:** the `video-worker` container consumes the default prefix (`QUEUE_PREFIX=streamtube`). `src/test/setup-env.ts` sets `QUEUE_PREFIX=streamtube-test`, so jobs enqueued by tests are never consumed by the real worker. Tests that need a consumer boot `VideoWorkerModule` in-process with the test prefix.

**Patterns:**
- Producer: enqueue, then assert with `queue.getJob(jobId)` / `queue.getJobs(['waiting'])` — and `await queue.obliterate({ force: true })` in `beforeEach`/`afterAll` to keep runs independent.
- Consumer/processor logic lives in a service (`VideoProcessingService`) — unit-test its branches with mocks and integration-test it against real DB + storage + FFmpeg by calling `process()` directly.
- Always `await app.close()` / `queue.close()` so Jest exits without open Redis handles.

---

## Email — Mailpit (Real SMTP Capture)

**Strategy:** Mailpit — a local SMTP server that captures all emails for inspection via its API. No emails are actually delivered.

**Setup:**
- Add Mailpit to `compose.yaml`:
```yaml
mailpit:
  image: axllent/mailpit
  ports:
    - "1025:1025"   # SMTP
    - "8025:8025"   # Web UI / API
```

**NestJS configuration:**
```typescript
// In mail module or config
{
  transport: {
    host: process.env.SMTP_HOST ?? 'localhost',
    port: Number(process.env.SMTP_PORT ?? 1025),
  },
}
```

**Integration test:**
```typescript
describe('MailService (integration)', () => {
  beforeEach(async () => {
    // Clear all captured emails via Mailpit API
    await fetch('http://localhost:8025/api/v1/messages', { method: 'DELETE' });
  });

  it('should send confirmation email', async () => {
    await mailService.sendConfirmation('user@test.com', 'token-123');

    // Query Mailpit API for captured emails
    const response = await fetch('http://localhost:8025/api/v1/messages');
    const data = await response.json();

    expect(data.messages).toHaveLength(1);
    expect(data.messages[0].To[0].Address).toBe('user@test.com');
    expect(data.messages[0].Subject).toContain('confirm');
  });
});
```

**Key points:**
- Mailpit captures ALL emails — no mocking, no side effects
- Use Mailpit's REST API (`http://localhost:8025/api/v1/messages`) to inspect sent emails
- Clear captured emails in `beforeEach` to ensure test isolation
- Web UI at `http://localhost:8025` for manual debugging
- Tests the full SMTP transport path — if the SMTP config is wrong, the test fails
