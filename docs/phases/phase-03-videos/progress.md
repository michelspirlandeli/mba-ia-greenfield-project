# phase-03-videos — Progress

**Status:** in_progress
**SIs:** 2/10 completed

**Pre-requisites (baseline red on `main`, fixed as separate `bugfix/*` branches merged into `dev`):**

- `bugfix/env-example-mail-from` — `.env.example` broke `docker compose` (DG-1).
- `bugfix/migrations-test-deadlock` — parallel `DROP ... CASCADE` deadlock + surviving enum types broke the migrations suite and cascaded into every later suite.
- `bugfix/lint-baseline` — `npm run lint` had 150 errors; fixed by typing test doubles (no rule relaxed).
- Baseline after fixes: 144 unit/integration + 52 e2e passing, `tsc` 0, lint 0 errors.

### SI-03.1 — Infraestrutura: dependências, configuração e serviços de storage e fila no Compose

- **Status:** completed
- **Tests:** 10 passing (`src/config/env.validation.integration-spec.ts`, 3 new); compose ACs verified manually (redis/minio healthy, `minio-init` exit 0, bucket `streamtube` listed, `ffmpeg`/`ffprobe` 5.1.9 in `nestjs-api`)
- **Observations:**
  - Installed versions: `@nestjs/bullmq@12.0.2`, `bullmq@6.7.12`, `@aws-sdk/client-s3` / `@aws-sdk/s3-request-presigner@3.1185.0`; exported API (`BullModule.forRootAsync`, `WorkerHost`, `UnrecoverableError`) checked against installed typings — the discrepancy flagged in `library-refs.md` is resolved.
  - Storage service runs `pgsty/silo` (TD-10 revision); the Compose service keeps the name `minio` so hosts match TD-10 (`http://minio:9000`).
  - CORS is server-wide (`MINIO_API_CORS_ALLOW_ORIGIN`), per TD-10 revision — `minio-init` only creates the bucket.
  - Testing guide `references/external-systems.md` updated: real S3-compatible storage + BullMQ/Redis with test prefix (IC-1 resolution).

### SI-03.2 — StorageModule: cliente S3 com endpoints interno e público

- **Status:** completed
- **Tests:** 7 passing (`storage.service.integration-spec.ts` 6 against the real storage, `storage.module.spec.ts` 1); full suite after SI-03.1: 147 unit/integration + 52 e2e
- **Observations:**
  - Both S3 clients use `requestChecksumCalculation`/`responseChecksumValidation: 'WHEN_REQUIRED'`: recent AWS SDK v3 adds flexible-checksum parameters to presigned `UploadPart` URLs, which would make the client's PUT of the real bytes fail.
  - `StorageModule` imports `ConfigModule.forFeature(storageConfig)` so it is self-contained for the worker context too.
  - Jest `testTimeout` raised to 30 s (unit/integration and e2e configs): the AppModule boot now also opens Redis/S3 clients and exceeded the 5 s default on the Windows bind mount under load (observed 44 e2e hook timeouts in one concurrent run; 52/52 after the change).

### SI-03.3 — Entidade Video, migration CreateVideos e relação com Channel

- **Status:** pending
- **Tests:** —
- **Observations:** none

### SI-03.4 — Fila de processamento: conexão BullMQ e producer do job `process-video`

- **Status:** pending
- **Tests:** —
- **Observations:** none

### SI-03.5 — Pré-cadastro do vídeo como rascunho e sessão de upload multipart

- **Status:** pending
- **Tests:** —
- **Observations:** none

### SI-03.6 — Conclusão do upload e disparo automático do processamento

- **Status:** pending
- **Tests:** —
- **Observations:** none

### SI-03.7 — MediaService: extração de metadados e thumbnail com ffprobe/FFmpeg

- **Status:** pending
- **Tests:** —
- **Observations:** none

### SI-03.8 — Video worker: consumo da fila, processamento e política de falha

- **Status:** pending
- **Tests:** —
- **Observations:** none

### SI-03.9 — Acesso público: metadados, streaming, download e thumbnail pela URL única

- **Status:** pending
- **Tests:** —
- **Observations:** none

### SI-03.10 — Pipeline ponta a ponta, contrato OpenAPI e documentação de IA

- **Status:** pending
- **Tests:** —
- **Observations:** none

