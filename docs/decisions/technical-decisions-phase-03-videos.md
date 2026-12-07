---
scope_type: phase
related_phases: [3]
status: decided
date: 2026-12-05
scope_description: "Backend foundation for video upload and processing: background queue technology, 10GB direct-to-storage upload protocol, object storage client and key layout, video worker runtime with FFmpeg, processing trigger and job contract, video status lifecycle and failure policy, unique video URL identifier, streaming/download delivery and upload limits."
---

# Technical Decisions — Phase 03: Upload e Processamento de Vídeos

_Subprojects in scope:_

- `nestjs-project/` — backend that delivers the videos module (pre-registration, multipart upload orchestration, completion, metadata, stream/download endpoints), the new Compose infrastructure (object storage, queue broker, video worker) and the worker process itself (FFmpeg/ffprobe).
- `next-frontend/` — Frontend deferred: the phase's capabilities are all backend/infrastructure capabilities (no `Tela`/`Página` bullet in Fase 03); the video player and upload UI belong to Fase 04/05. Cross-layer TDs below (TD-02, TD-07, TD-08, TD-09) define the HTTP contract the future frontend will consume, but no frontend code is written in this phase.

_Sources consulted:_ NestJS docs — Queues (`docs.nestjs.com/techniques/queues`); BullMQ docs — Retrying failing jobs (`docs.bullmq.io`); AWS S3 User Guide — Multipart upload limits (`docs.aws.amazon.com/AmazonS3/latest/userguide/qfacts.html`); `fluent-ffmpeg` repository (archived 2025-05-22, npm-deprecated). The context7 MCP server is not configured in this repository's `.mcp.json`; official documentation was fetched directly instead.

---

## TD-01: Background Queue Technology

**Scope:** Backend

**Capability:** Serviço de processamento em segundo plano (filas)

**Context:** The architecture diagram lists the Message Queue container as "TBD". Video processing (ffprobe + thumbnail extraction over files up to 10GB) must run outside the API request cycle. The queue must run as a real Compose service, survive API restarts, support retries with backoff, and be consumable by a separate worker process. Installed stack: NestJS 11, TypeORM 0.3, PostgreSQL 17 — no broker exists today.

**Options:**

### Option A: BullMQ + Redis (`@nestjs/bullmq`)
- Redis-backed job queue. NestJS ships an official integration (`@nestjs/bullmq`): `BullModule.forRootAsync` for the connection, `registerQueue` per queue, `@InjectQueue` producers, `@Processor` + `WorkerHost` consumers. Adds a `redis` service to Compose.
- **Pros:** Official NestJS recipe (the older `@nestjs/bull` is in maintenance mode). First-class retries (`attempts`, `fixed`/`exponential` backoff), `UnrecoverableError` to stop retrying, idempotent enqueue via custom `jobId`, stalled-job recovery, concurrency per worker. Worker can be a separate container using the same codebase.
- **Cons:** New infrastructure (Redis) to operate; Redis persistence (AOF) must be enabled for durability. Job payloads live outside PostgreSQL (no transactional enqueue with the DB write).

### Option B: RabbitMQ (`amqplib` / `@golevelup/nestjs-rabbitmq`)
- AMQP broker with exchanges and queues. NestJS microservices transport or a community module publishes/consumes messages. Adds a `rabbitmq` service to Compose.
- **Pros:** Mature message broker, routing flexibility (fanout/topic), strong delivery guarantees with acks, management UI.
- **Cons:** Retries with backoff require dead-letter exchanges + TTL queues wiring (no built-in job semantics). Heavier mental model for a single job type. Community NestJS module (not core). More configuration surface for zero routing needs.

### Option C: pg-boss (PostgreSQL-backed queue)
- Job queue stored in PostgreSQL tables using `SKIP LOCKED`. No new container; reuses the existing `db` service.
- **Pros:** Zero new infrastructure. Enqueue can share the transaction with the `videos` row insert (true transactional outbox). Retries and backoff built in.
- **Cons:** No official NestJS integration. Queue load competes with the OLTP database. The architecture diagram models the queue as a separate container — this option collapses it into the DB. Smaller ecosystem.

**Recommendation:** BullMQ + Redis — it is the officially documented NestJS queue integration for NestJS 11, gives retries/backoff/unrecoverable errors out of the box for a single job type ("process video"), and materializes the architecture diagram's Message Queue as a real Compose container. The lack of transactional enqueue is mitigated by TD-05 (enqueue happens after the DB status change, with a deterministic `jobId` so re-enqueue is idempotent).

**Decision:** A (BullMQ + Redis)
**Libraries:** @nestjs/bullmq@^11.0.5, bullmq@^5.81.x
**Revisions:**
- 2026-12-05 — Libraries pinned to `@nestjs/bullmq@^11.0.5` + `bullmq@^5.81.x` instead of `@nestjs/bullmq@^12` + `bullmq@^6`. Rationale: found in SI-03.4 — `@nestjs/bullmq@12` ships ESM-only (NestJS 12 line) and cannot be loaded by the project's CommonJS/ts-jest toolchain on NestJS 11; the 11.x line is the major aligned with the installed NestJS (peer `bullmq ^3–^5`). API used (`BullModule.forRootAsync`, `registerQueue`, `InjectQueue`, `Processor`/`WorkerHost`, `UnrecoverableError`) is identical.

---

## TD-02: Large File Upload Protocol (up to 10GB)

**Scope:** Cross-layer

**Capability:** Upload de vídeos com suporte a arquivos de até 10GB sem impacto na performance

**Context:** Files up to 10GB must be uploaded "sem travar o sistema" and the project plan's Pontos de Atenção requires that the upload can "retomar em caso de falha de conexão". A single S3 `PutObject` is capped at 5GB, so 10GB requires either a chunked protocol or streaming through a server. The protocol defines the handshake between the future frontend and the API (cross-layer).

**Options:**

### Option A: Stream through the API (multipart/form-data piped to storage)
- Client POSTs the file to the API; the API streams the body (busboy) straight into an S3 multipart upload without buffering in memory.
- **Pros:** Single request for the client; API fully controls the bytes (validation, virus scan hooks).
- **Cons:** 10GB of traffic flows through the API process for the whole upload — long-lived connections, CPU and bandwidth contention with every other endpoint ("travar o sistema"). Not resumable: a dropped connection restarts from byte 0. Exactly what the phase forbids.

### Option B: S3 Multipart Upload with presigned part URLs (direct to storage)
- API starts a multipart upload (`CreateMultipartUpload`), returns presigned `UploadPart` URLs; the client PUTs each part directly to the object storage and collects ETags; the client calls the API to complete (`CompleteMultipartUpload`). Parts already uploaded can be listed (`ListParts`) to resume.
- **Pros:** Zero file bytes through the API — the API only signs URLs (milliseconds). Resumable per part (re-sign only missing parts). Parallel part uploads. Native S3 API, identical on MinIO (dev) and AWS S3 (prod). 10,000 parts × up to 5GiB covers 10GB easily.
- **Cons:** Multi-step handshake (start → sign parts → PUT parts → complete) that the frontend must implement. Storage endpoint must be reachable by the client (public endpoint distinct from the internal Compose host). Abandoned multipart uploads consume storage until aborted.

### Option C: tus resumable upload protocol (tusd server)
- Open resumable-upload protocol; a `tusd` container receives chunks via `PATCH` and stores them in S3; hooks notify the API on completion.
- **Pros:** Standardized resumability, mature clients (`tus-js-client`, Uppy).
- **Cons:** Adds another server (tusd) plus webhook wiring to correlate uploads with `videos` rows. Bytes flow through tusd (another hop) instead of straight to storage. Duplicates what S3 multipart already provides natively.

**Recommendation:** S3 Multipart Upload with presigned part URLs — it is the only option that keeps the API completely out of the byte path while also delivering the resumability required by the project plan, and it uses the same S3 API that MinIO (dev) and S3 (prod) expose, with no additional server.

**Decision:** B (S3 Multipart Upload with presigned part URLs)
**Libraries:** @aws-sdk/client-s3@^3.x, @aws-sdk/s3-request-presigner@^3.x

---

## TD-03: Object Storage Client Library and Bucket/Key Layout

**Scope:** Backend

**Capability:** Serviço de armazenamento de arquivos (vídeos e thumbnails)

**Context:** The storage product is given (S3-compatible: MinIO locally, S3 in production). What remains open is the client library used by the API and the worker, and how buckets and object keys are organized. The key layout is a cross-component contract: the API writes original keys, the worker reads originals and writes thumbnails, Compose provisions the buckets.

**Options:**

### Option A: AWS SDK v3 (`@aws-sdk/client-s3` + `@aws-sdk/s3-request-presigner`), single bucket with prefixes
- Official modular AWS SDK, configured with a custom `endpoint` + `forcePathStyle: true` for MinIO. One bucket (e.g., `streamtube`) with prefixes `videos/{videoId}/original` and `thumbnails/{videoId}.jpg`.
- **Pros:** Works unchanged against AWS S3 in production (only env changes). Full multipart + presigner support. One bucket simplifies provisioning, CORS and lifecycle rules; keys derived from the immutable video UUID never collide.
- **Cons:** SDK is verbose (command objects). Single bucket means one policy for both object kinds (acceptable — all objects are private and served via presigned URLs).

### Option B: AWS SDK v3, separate buckets (`videos`, `thumbnails`)
- Same client, two buckets.
- **Pros:** Independent lifecycle/retention and access policies per object kind (e.g., public-read thumbnails later).
- **Cons:** Twice the provisioning (bucket creation, CORS) in Compose and in prod; no current requirement for divergent policies.

### Option C: MinIO JavaScript client (`minio`)
- MinIO's own SDK, S3-compatible.
- **Pros:** Simpler API surface, `presignedPutObject`/`presignedGetObject` helpers.
- **Cons:** Ties code to a dev-time vendor SDK while production targets AWS S3; multipart presigned part URLs are less ergonomic than in the AWS SDK.

**Recommendation:** AWS SDK v3 with a single bucket and UUID-derived key prefixes — the production target is S3, so the official SDK avoids a vendor swap later, and a single private bucket keeps Compose provisioning and CORS configuration to one place while key prefixes keep videos and thumbnails separated.

**Decision:** A (AWS SDK v3, single bucket with prefixes)
**Libraries:** @aws-sdk/client-s3@^3.x, @aws-sdk/s3-request-presigner@^3.x

---

## TD-04: Video Worker Runtime and FFmpeg Integration

**Scope:** Backend

**Capability:** Transversal — covers: "Processamento automático do vídeo após upload (extração de duração e metadados)", "Geração automática de thumbnail a partir de um frame do vídeo"

**Context:** The architecture diagram has a dedicated "Video Worker (FFmpeg)" container that consumes jobs, processes videos and updates DB and storage. Decisions: where the worker code lives, how it runs, and how it invokes FFmpeg/ffprobe. Depends on TD-01 (queue) and TD-03 (storage).

**Options:**

### Option A: Same NestJS codebase, separate entrypoint and container; system `ffmpeg`/`ffprobe` via `child_process.spawn`
- `nestjs-project/src/worker.ts` boots a Nest application context (no HTTP) importing only the worker module (TypeORM, storage, queue consumer). A `video-worker` Compose service runs it from the same image, which installs the `ffmpeg` Debian package. The worker invokes `ffprobe -print_format json` and `ffmpeg -frames:v 1` with `spawn` (no shell), reading the original through a short-lived presigned GET URL (FFmpeg seeks over HTTP range requests — no 10GB local download).
- **Pros:** Reuses entities, config factories, TypeORM data source and the storage service — no duplicated domain code. Separate container = isolated CPU from the API. No wrapper library to go stale. Integration tests can call the real binaries.
- **Cons:** API and worker share one `package.json`/image (larger image because of FFmpeg). Must parse ffprobe JSON ourselves.

### Option B: Separate subproject (`video-worker/`) with its own package
- New Node (or other language) project with its own dependencies.
- **Pros:** Strict deployment independence; the worker could use a different runtime.
- **Cons:** Duplicates entity/config/storage code or requires a shared package (monorepo tooling not yet decided). More CI/test setup. Overkill for a single job type.

### Option C: In-process consumer inside the API (`@Processor` in `nestjs-api`)
- The API process also consumes jobs.
- **Pros:** Simplest wiring, one container.
- **Cons:** FFmpeg CPU load competes with HTTP handling — contradicts "sem bloquear o usuário" and the diagram's separate worker container.

_Wrapper libraries such as `fluent-ffmpeg` were excluded: the repository was archived on 2025-05-22 and the npm package is deprecated._

**Recommendation:** Same codebase, separate entrypoint/container, system FFmpeg via `spawn` — it materializes the separate Video Worker container from the architecture diagram while reusing the existing entities, config and storage code, and avoids depending on an archived wrapper library.

**Decision:** A (Same codebase, separate entrypoint and container; system ffmpeg/ffprobe via spawn)
**Libraries:** —

---

## TD-05: Upload Completion Detection and Processing Trigger

**Scope:** Backend

**Capability:** Processamento automático do vídeo após upload (extração de duração e metadados)

**Context:** Processing must start automatically once the upload finishes. With direct-to-storage uploads (TD-02), the API does not see the bytes, so something must signal completion and enqueue the job. Depends on TD-01 and TD-02.

**Options:**

### Option A: Client-driven completion endpoint
- After uploading all parts, the client calls `POST /videos/{id}/upload/complete` with the part ETags. The API calls `CompleteMultipartUpload`, moves the video to `processing`, and enqueues `process-video` with `jobId = videoId` (idempotent).
- **Pros:** Deterministic and synchronous from the client's view (it knows the upload was accepted). Same behavior on MinIO and S3 — no storage-side configuration. Validates ownership and state in the API before enqueueing. Easy to test end-to-end.
- **Cons:** If the client never calls complete, the video stays in `draft` (acceptable — the upload is genuinely unfinished).

### Option B: Storage event notifications
- MinIO/S3 emits `s3:ObjectCreated:CompleteMultipartUpload` to a webhook/queue; a listener enqueues processing.
- **Pros:** Triggers even if the client crashes right after the last part.
- **Cons:** The client still has to call `CompleteMultipartUpload` (needs credentials or an API call anyway). Notification wiring differs between MinIO and S3 (SNS/SQS/EventBridge). Harder to test and to correlate with ownership checks.

**Recommendation:** Client-driven completion endpoint — the client must ask the API to complete the multipart upload anyway (it has no storage credentials), so this single call is the natural, portable trigger; `jobId = videoId` makes a repeated completion request idempotent.

**Decision:** A (Client-driven completion endpoint)
**Libraries:** —

---

## TD-06: Video Status Lifecycle and Processing Failure Policy

**Scope:** Backend

**Capability:** Transversal — covers: "Pré-cadastro automático do vídeo como rascunho ao iniciar o upload", "Processamento automático do vídeo após upload (extração de duração e metadados)"

**Context:** The video row is created when the upload starts and must reflect its lifecycle in the database. Processing can fail (corrupt file, transient storage/DB error). The status values are a contract between API (writes `draft`/`processing`), worker (writes `ready`/`failed`) and future phases (Fase 04 publication flow, Fase 05 player).

**Options:**

### Option A: Four states `draft → processing → ready | failed`, bounded retries then terminal `failed`
- `draft` on pre-registration; `processing` when upload completes and the job is enqueued; `ready` when metadata + thumbnail are stored; `failed` after the last retry attempt (3 attempts, exponential backoff). Invalid media (ffprobe finds no video stream) throws `UnrecoverableError` → `failed` immediately. A `failure_reason` column stores the last error message.
- **Pros:** Matches the phase brief exactly (rascunho → processando → pronto/erro). Transient errors heal automatically; permanent errors fail fast. Few states = simple guards (`stream` only when `ready`).
- **Cons:** No distinction between "uploading" and "uploaded but not yet completed" (both `draft`).

### Option B: Granular states (`draft`, `uploading`, `uploaded`, `processing`, `ready`, `failed`)
- **Pros:** Finer observability of where a video is stuck.
- **Cons:** More transitions to guard and test; `uploading` cannot be observed reliably since parts go straight to storage.

### Option C: Four states, no automatic retry
- **Pros:** Simplest worker.
- **Cons:** A transient storage/DB hiccup permanently fails a 10GB upload — the user must re-upload.

**Recommendation:** Four states with bounded retries and `UnrecoverableError` for invalid media — it mirrors the lifecycle the phase requires, keeps guards simple, and uses BullMQ's built-in retry semantics so only genuine failures reach the terminal `failed` state.

**Decision:** A (Four states, bounded retries, UnrecoverableError for invalid media)
**Libraries:** —

---

## TD-07: Unique Video URL Identifier

**Scope:** Cross-layer

**Capability:** URL única por vídeo, sem conflito com outros vídeos

**Context:** Each video needs a short, unique URL that never conflicts with another (project plan, Pontos de Atenção: "URL curta e única"). The identifier appears in public URLs (`/videos/{id}` on API, watch page in the future frontend), so it is a cross-layer contract.

**Options:**

### Option A: Expose the UUID primary key
- **Pros:** Already unique; no extra column.
- **Cons:** 36 characters — not "short". Leaks the internal key.

### Option B: Random short ID (11 chars base64url from `crypto.randomBytes`) in a dedicated unique column
- Generate 8 random bytes → 11-char base64url string (YouTube-like). Stored in `videos.slug` with a `UNIQUE` index; on the (astronomically rare) unique violation, regenerate and retry.
- **Pros:** Short, URL-safe, non-sequential (not enumerable). 64 bits of entropy. No dependency (Node `crypto`). Uniqueness guaranteed by the DB constraint, not by luck.
- **Cons:** Extra column and retry path on insert.

### Option C: Encoded sequential ID (Sqids/Hashids over a serial)
- **Pros:** Short and collision-free by construction.
- **Cons:** Adds a dependency and a serial column; encoded IDs are reversible to the sequence (enumerable/count leakage).

**Recommendation:** Random 11-char base64url ID in a unique column — it satisfies "curta e única" with database-enforced uniqueness, is not enumerable, and needs no new dependency.

**Decision:** B (Random 11-char base64url ID in unique column)
**Libraries:** —

---

## TD-08: Streaming and Download Delivery

**Scope:** Cross-layer

**Capability:** Transversal — covers: "Reprodução via streaming (sem necessidade de download completo)", "Download do vídeo pelo usuário"

**Context:** Playback must start without downloading the whole file, and users must be able to download the video. The architecture diagram states that the frontend "streams from Object Storage". Depends on TD-03.

**Options:**

### Option A: API redirects (302) to short-lived presigned GET URLs
- `GET /videos/{slug}/stream` → `302` to a presigned URL; the storage serves `Range` requests with `206 Partial Content`. `GET /videos/{slug}/download` → `302` to a presigned URL with `ResponseContentDisposition: attachment`.
- **Pros:** Bytes flow storage → client (matches the diagram); range/seek handled natively by S3/MinIO; API cost is one signature per request. Stable API URL for the player even though the underlying URL expires.
- **Cons:** Presigned URLs must be signed against a client-reachable public endpoint. URLs expire (player re-requests the API URL).

### Option B: API proxies bytes with Range support
- API reads `Range`, calls `GetObject` with that range and pipes the body with `206`.
- **Pros:** Storage stays private/internal; full control over headers.
- **Cons:** Every watched byte flows through the API — the same load problem that TD-02 avoids for upload. Contradicts "streams from Object Storage".

### Option C: HLS adaptive streaming (transcode to segments)
- Worker transcodes to multiple renditions + `.m3u8` playlists.
- **Pros:** Adaptive bitrate, industry standard for large platforms.
- **Cons:** Transcoding 10GB files is CPU-heavy and is not a phase capability (only metadata + thumbnail are required). Large scope increase.

**Recommendation:** 302 redirect to presigned GET URLs — it delivers progressive streaming with HTTP range requests (206) directly from object storage as the architecture diagram prescribes, keeps the API out of the byte path, and reuses the same mechanism (with an attachment disposition) for download. HLS can be revisited if adaptive bitrate becomes a requirement.

**Decision:** A (302 redirect to presigned GET URLs)
**Libraries:** —

---

## TD-09: Upload Policy — Size Cap, Part Size, Content Types and URL Expiry

**Scope:** Cross-layer

**Capability:** Upload de vídeos com suporte a arquivos de até 10GB sem impacto na performance

**Context:** The multipart handshake (TD-02) needs concrete limits that both the API validation and the future frontend uploader must honor: maximum file size, part size, accepted content types, and presigned URL lifetime. S3 limits: 10,000 parts, part size 5MiB–5GiB (last part unbounded below). Depends on TD-02.

**Options:**

### Option A: Server-computed fixed part size
- Client declares `fileName`, `fileSize`, `contentType`. API rejects `fileSize > 10 GiB` (10,737,418,240 bytes) and non-`video/*` content types; part size fixed at 100 MiB (≤ 103 parts for 10GB); API returns `partSize` and `partCount`; presigned part URLs expire in 1 hour and can be re-requested for any part number (resume).
- **Pros:** Single source of truth for chunking (client just slices by `partSize`). Moderate part size = few signing round-trips, small retry cost per failed part. Re-signable URLs make expiry harmless for slow uploads.
- **Cons:** Fixed size not tuned per network quality.

### Option B: Client-chosen part size within bounds
- Client sends desired `partSize` (validated between 5 MiB and 5 GiB, ≤ 10,000 parts).
- **Pros:** Uploader can adapt to bandwidth.
- **Cons:** More validation paths and more ways for clients to misconfigure; no current need.

**Recommendation:** Server-computed fixed part size (100 MiB), 10 GiB cap, `video/*` allowlist and 1-hour re-signable part URLs — keeps the contract simple for the future frontend and puts all multipart arithmetic in one place on the server.

**Decision:** A (Server-computed fixed 100 MiB part size, 10 GiB cap, video/*, 1h re-signable URLs)
**Libraries:** —

---

## TD-10: Storage Endpoint Topology, Bucket CORS and Environment-Key Contract

**Scope:** Cross-layer

**Capability:** Transversal — covers: "Serviço de armazenamento de arquivos (vídeos e thumbnails)", "Upload de vídeos com suporte a arquivos de até 10GB sem impacto na performance", "Reprodução via streaming (sem necessidade de download completo)"

**Context:** _Added after `/plan-validate` raised MD-1._ Presigned URLs (TD-02, TD-08) embed the host they were signed for (SigV4 signs the `host` header). Inside Compose the API and the worker reach storage at the service name (`minio:9000`), which a browser cannot resolve; the browser reaches MinIO at the published port (`localhost:9000`). Browser `PUT`s to presigned part URLs also need bucket CORS that exposes the `ETag` header (required by `CompleteMultipartUpload`). The env keys are a cross-component contract (Joi schema + `compose.yaml` + `.env.example` + API + worker).

**Options:**

### Option A: Dual endpoint (internal + public), CORS provisioned by an init container
- `S3_ENDPOINT` (internal, `http://minio:9000`) for server-side operations; `S3_PUBLIC_ENDPOINT` (client-reachable, `http://localhost:9000` in dev, the S3/CDN URL in prod) used only to sign client-facing URLs. A one-shot `minio-init` service (`minio/mc`) creates the bucket and applies CORS (`ExposeHeaders: ETag`). Keys: `S3_ENDPOINT`, `S3_PUBLIC_ENDPOINT`, `S3_REGION`, `S3_ACCESS_KEY`, `S3_SECRET_KEY`, `S3_BUCKET`, `REDIS_HOST`, `REDIS_PORT`. Tests that run inside the container point `S3_PUBLIC_ENDPOINT` at the internal endpoint.
- **Pros:** Respects the "service name, never localhost" rule for every server-side connection while still producing browser-usable URLs. Zero changes needed on the developer host. Same keys map 1:1 to AWS S3 in production.
- **Cons:** Two S3 client instances (internal/public) in the storage service. One extra short-lived Compose service.

### Option B: Single endpoint resolvable everywhere (hosts-file alias)
- Sign everything with `http://minio:9000` and require developers to map `minio` → `127.0.0.1` in their hosts file.
- **Pros:** One client, one URL.
- **Cons:** Manual host-machine setup for every developer; fragile and undocumented-by-default; does not translate to production.

### Option C: Reverse-proxy storage behind the API host
- API (or an nginx sidecar) proxies `/storage/*` to MinIO so URLs share the API origin.
- **Pros:** Same-origin URLs, no CORS.
- **Cons:** Puts every upload/stream byte back through a proxy hop — contradicts TD-02/TD-08's goal of keeping bytes off the API. Extra component.

**Recommendation:** Dual endpoint with an init container for bucket + CORS — it is the only option that keeps server-side connections on Compose service names (CLAUDE.md Docker Networking rule) while giving the client reachable presigned URLs, and it maps directly to S3 in production by changing env values only.

**Decision:** A (Dual endpoint, CORS provisioned by init container)
**Libraries:** —
**Revisions:**
- 2026-12-05 — CORS is configured server-wide via `MINIO_API_CORS_ALLOW_ORIGIN` on the storage service (community MinIO answers `PutBucketCors` with 501 Not Implemented and already exposes `ETag` by default); the init container only creates the bucket. Bucket-level CORS (`ExposeHeaders: ETag`) remains the production setting on AWS S3. Rationale: correction found during plan-build — the original prose assumed a bucket-CORS API that community MinIO does not implement.
- 2026-12-05 — The storage image is `pgsty/silo` (community-maintained, drop-in fork of the open-source MinIO server: same S3 API, env vars and `mc` client) pinned to `RELEASE.2026-09-16T00-00-00Z`, because upstream MinIO was archived and its `minio/minio` / `minio/mc` images are no longer pullable (Docker Hub removed, quay.io requires authentication). Rationale: the original assumption that `minio/minio` is available no longer holds; the S3-compatible contract of TD-02/TD-03/TD-08 is unchanged.
- 2026-12-05 — Env-key contract gains `QUEUE_PREFIX` (BullMQ key prefix, default `streamtube`); the test runner overrides it (`streamtube-test`) together with `S3_PUBLIC_ENDPOINT`. Rationale: found during plan-build — the `video-worker` container and the test suites share the same Redis, so without a separate prefix the real worker would consume jobs enqueued by tests, making queue tests non-deterministic.

---

## TD-11: Abandoned Multipart Uploads and Stale Drafts

**Scope:** Backend

**Capability:** Serviço de armazenamento de arquivos (vídeos e thumbnails)

**Context:** _Added after `/plan-validate` raised MD-2._ With direct multipart uploads (TD-02), a client that never completes leaves uploaded parts in storage (billed space) and a `draft` row in the DB. The project plan's Pontos de Atenção asks to plan storage growth and costs from the start.

**Options:**

### Option A: Storage-native expiry of incomplete multipart uploads; drafts kept for the owner
- Rely on the storage to abort incomplete multipart uploads: MinIO's `api stale_uploads_expiry` (default 24h) in dev, an S3 lifecycle rule `AbortIncompleteMultipartUpload` in prod. The `draft` row stays (owner can retry/see it); deleting drafts is part of video management (Fase 04).
- **Pros:** No application code; uses guaranteed storage behavior; parts (the costly part) are reclaimed.
- **Cons:** Draft rows accumulate until Fase 04 delivers deletion; upload id of an expired draft becomes unusable (client must start a new upload).

### Option B: Scheduled cleanup job (BullMQ job scheduler)
- A repeatable job aborts multipart uploads and deletes `draft` rows older than N hours.
- **Pros:** Cleans both storage and DB; configurable retention.
- **Cons:** New scheduled-job code path and tests in a phase whose capabilities do not mention cleanup; deletes user data without a management UI to explain it.

### Option C: Explicitly defer all cleanup
- **Pros:** Zero work now.
- **Cons:** Orphan parts accumulate in storage indefinitely in environments without default expiry (AWS S3 has none by default).

**Recommendation:** Storage-native expiry with drafts kept for the owner — it reclaims the expensive bytes without new application code, and leaves draft deletion to the video-management phase where users can see and act on it.

**Decision:** A (Storage-native expiry of incomplete multipart uploads; drafts kept)
**Libraries:** —

---

## Decisions Summary

| ID | Scope | Decision | Recommendation | Choice |
|----|-------|----------|---------------|--------|
| TD-01 | Backend | Background Queue Technology | BullMQ + Redis (`@nestjs/bullmq`) | A (BullMQ + Redis) |
| TD-02 | Cross-layer | Large File Upload Protocol (up to 10GB) | S3 Multipart Upload with presigned part URLs | B (S3 Multipart presigned) |
| TD-03 | Backend | Object Storage Client Library and Bucket/Key Layout | AWS SDK v3, single bucket, UUID key prefixes | A (AWS SDK v3, single bucket) |
| TD-04 | Backend | Video Worker Runtime and FFmpeg Integration | Same codebase, separate entrypoint/container, system FFmpeg via `spawn` | A (Same codebase, separate container, spawn) |
| TD-05 | Backend | Upload Completion Detection and Processing Trigger | Client-driven completion endpoint | A (Client-driven completion endpoint) |
| TD-06 | Backend | Video Status Lifecycle and Processing Failure Policy | 4 states + bounded retries + `UnrecoverableError` | A (4 states + bounded retries) |
| TD-07 | Cross-layer | Unique Video URL Identifier | Random 11-char base64url in unique column | B (Random 11-char base64url) |
| TD-08 | Cross-layer | Streaming and Download Delivery | 302 to presigned GET URLs (Range/206 from storage) | A (302 to presigned GET) |
| TD-09 | Cross-layer | Upload Policy — Size Cap, Part Size, Content Types, URL Expiry | Server-computed 100 MiB parts, 10 GiB cap, `video/*`, 1h URLs | A (Fixed 100 MiB parts, 10 GiB cap) |
| TD-10 | Cross-layer | Storage Endpoint Topology, Bucket CORS and Env-Key Contract | Dual endpoint + init container | A (Dual endpoint + init container) |
| TD-11 | Backend | Abandoned Multipart Uploads and Stale Drafts | Storage-native expiry, drafts kept | A (Storage-native expiry) |
