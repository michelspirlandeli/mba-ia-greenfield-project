---
kind: phase
name: phase-03-videos
sources_mtime:
  docs/project-plan.md: "2026-12-05T11:16:18-03:00"
  docs/decisions/technical-decisions-phase-03-videos.md: "2026-12-05T14:00:18-03:00"
  docs/decisions/technical-decisions-openapi-docs-nestjs.md: "2026-12-05T11:16:18-03:00"
  docs/decisions/technical-decisions-phase-02-auth.md: "2026-12-05T11:16:18-03:00"
  docs/decisions/technical-decisions-phase-01-configuracao-base.md: "2026-12-05T11:16:18-03:00"
  docs/phases/phase-01-configuracao-base/context.md: "2026-12-05T11:16:18-03:00"
  docs/phases/phase-02-auth/context.md: "2026-12-05T11:16:18-03:00"
  .claude/skills/testing-guide-nestjs-project/SKILL.md: "2026-12-05T11:16:18-03:00"
---

# phase-03-videos — Context

## Scope

**Phase name:** Fase 03 — Upload e Processamento de Vídeos

**Capabilities** (literal, `docs/project-plan.md`):

- Serviço de armazenamento de arquivos (vídeos e thumbnails)
- Serviço de processamento em segundo plano (filas)
- Upload de vídeos com suporte a arquivos de até 10GB sem impacto na performance
- Pré-cadastro automático do vídeo como rascunho ao iniciar o upload
- Processamento automático do vídeo após upload (extração de duração e metadados)
- Geração automática de thumbnail a partir de um frame do vídeo
- URL única por vídeo, sem conflito com outros vídeos
- Reprodução via streaming (sem necessidade de download completo)
- Download do vídeo pelo usuário

**Out of scope:** _Not specified in project-plan.md._ Boundary by neighbors: editing video info, categories, custom thumbnail, visibility (public/unlisted) and the draft → publication flow belong to Fase 04; the player page, view count and download button UI belong to Fase 05.

**Deliverables:** upload de até 10GB funcional, processamento automático do vídeo, streaming funcionando, URLs únicas geradas.

**Affected subprojects:** `nestjs-project/` _(inferred — the Fase 03 section names no subproject; every capability is backend/infrastructure, and the architecture diagram places Object Storage, Message Queue and Video Worker behind the API)._

**Deferred subprojects:** `next-frontend/` — no capability bullet of Fase 03 is a screen; upload UI and player belong to Fases 04/05.

**Sequencing notes:** Depende de: Fase 01, Fase 02. "Upload de arquivos grandes sem travar o sistema, processamento automático do vídeo e geração de URL única."

**Neighbors (for boundary detection only):**

- **Phase 02 (Cadastro, Login e Gerenciamento de Conta):** Fluxo completo de criação de conta, confirmação por e-mail, login, logout e recuperação de senha.
- **Phase 04 (Gerenciamento de Vídeos e Canal; Depende de: Fase 02, Fase 03):** Edição das informações do vídeo, fluxo de rascunho e publicação, painel de administração do canal e página pública.

## Decisions Index

| Ref | Source | Scope | Topic | Status | Decision | Libraries |
|-----|--------|-------|-------|--------|----------|-----------|
| phase-03-videos/TD-01 | technical-decisions-phase-03-videos.md | Backend | Background Queue Technology | decided | A (BullMQ + Redis) — rev. 2026-12-05 | @nestjs/bullmq@^11.0.5, bullmq@^5.81.x |
| phase-03-videos/TD-02 | technical-decisions-phase-03-videos.md | Cross-layer | Large File Upload Protocol (up to 10GB) | decided | B (S3 Multipart presigned) | @aws-sdk/client-s3@^3.x, @aws-sdk/s3-request-presigner@^3.x |
| phase-03-videos/TD-03 | technical-decisions-phase-03-videos.md | Backend | Object Storage Client Library and Bucket/Key Layout | decided | A (AWS SDK v3, single bucket) | @aws-sdk/client-s3@^3.x, @aws-sdk/s3-request-presigner@^3.x |
| phase-03-videos/TD-04 | technical-decisions-phase-03-videos.md | Backend | Video Worker Runtime and FFmpeg Integration | decided | A (Same codebase, separate container, spawn) | — |
| phase-03-videos/TD-05 | technical-decisions-phase-03-videos.md | Backend | Upload Completion Detection and Processing Trigger | decided | A (Client-driven completion endpoint) | — |
| phase-03-videos/TD-06 | technical-decisions-phase-03-videos.md | Backend | Video Status Lifecycle and Processing Failure Policy | decided | A (4 states + bounded retries) | — |
| phase-03-videos/TD-07 | technical-decisions-phase-03-videos.md | Cross-layer | Unique Video URL Identifier | decided | B (Random 11-char base64url) | — |
| phase-03-videos/TD-08 | technical-decisions-phase-03-videos.md | Cross-layer | Streaming and Download Delivery | decided | A (302 to presigned GET) | — |
| phase-03-videos/TD-09 | technical-decisions-phase-03-videos.md | Cross-layer | Upload Policy — Size Cap, Part Size, Content Types, URL Expiry | decided | A (Fixed 100 MiB parts, 10 GiB cap) | — |
| phase-03-videos/TD-10 | technical-decisions-phase-03-videos.md | Cross-layer | Storage Endpoint Topology, Bucket CORS and Env-Key Contract | decided | A (Dual endpoint + init container) — rev. 2026-12-05 | — |
| phase-03-videos/TD-11 | technical-decisions-phase-03-videos.md | Backend | Abandoned Multipart Uploads and Stale Drafts | decided | A (Storage-native expiry) | — |

_Source files:_

- phase-03-videos — `docs/decisions/technical-decisions-phase-03-videos.md` (scope_type: phase)

## Capability Coverage

| Capability (from project-plan.md) | Covered by |
|-----------------------------------|------------|
| Serviço de armazenamento de arquivos (vídeos e thumbnails) | phase-03-videos/TD-03, phase-03-videos/TD-10, phase-03-videos/TD-11 |
| Serviço de processamento em segundo plano (filas) | phase-03-videos/TD-01 |
| Upload de vídeos com suporte a arquivos de até 10GB sem impacto na performance | phase-03-videos/TD-02, phase-03-videos/TD-09, phase-03-videos/TD-10 |
| Pré-cadastro automático do vídeo como rascunho ao iniciar o upload | phase-03-videos/TD-06 |
| Processamento automático do vídeo após upload (extração de duração e metadados) | phase-03-videos/TD-04, phase-03-videos/TD-05, phase-03-videos/TD-06 |
| Geração automática de thumbnail a partir de um frame do vídeo | phase-03-videos/TD-04 |
| URL única por vídeo, sem conflito com outros vídeos | phase-03-videos/TD-07 |
| Reprodução via streaming (sem necessidade de download completo) | phase-03-videos/TD-08, phase-03-videos/TD-10 |
| Download do vídeo pelo usuário | phase-03-videos/TD-08 |

## Decisions Detail

### phase-03-videos/TD-01

**Recommendation:** BullMQ + Redis — it is the officially documented NestJS queue integration for NestJS 11, gives retries/backoff/unrecoverable errors out of the box for a single job type ("process video"), and materializes the architecture diagram's Message Queue as a real Compose container. The lack of transactional enqueue is mitigated by TD-05 (enqueue happens after the DB status change, with a deterministic `jobId` so re-enqueue is idempotent).
**Libraries:** @nestjs/bullmq@^11.0.5, bullmq@^5.81.x
**Revisions:**
- 2026-12-05 — Libraries pinned to `@nestjs/bullmq@^11.0.5` + `bullmq@^5.81.x` instead of `@nestjs/bullmq@^12` + `bullmq@^6`. Rationale: found in SI-03.4 — `@nestjs/bullmq@12` ships ESM-only (NestJS 12 line) and cannot be loaded by the project's CommonJS/ts-jest toolchain on NestJS 11; the 11.x line is the major aligned with the installed NestJS (peer `bullmq ^3–^5`). API used (`BullModule.forRootAsync`, `registerQueue`, `InjectQueue`, `Processor`/`WorkerHost`, `UnrecoverableError`) is identical.

### phase-03-videos/TD-02

**Recommendation:** S3 Multipart Upload with presigned part URLs — it is the only option that keeps the API completely out of the byte path while also delivering the resumability required by the project plan, and it uses the same S3 API that MinIO (dev) and S3 (prod) expose, with no additional server.
**Libraries:** @aws-sdk/client-s3@^3.x, @aws-sdk/s3-request-presigner@^3.x

### phase-03-videos/TD-03

**Recommendation:** AWS SDK v3 with a single bucket and UUID-derived key prefixes — the production target is S3, so the official SDK avoids a vendor swap later, and a single private bucket keeps Compose provisioning and CORS configuration to one place while key prefixes keep videos and thumbnails separated.
**Libraries:** @aws-sdk/client-s3@^3.x, @aws-sdk/s3-request-presigner@^3.x

### phase-03-videos/TD-04

**Recommendation:** Same codebase, separate entrypoint/container, system FFmpeg via `spawn` — it materializes the separate Video Worker container from the architecture diagram while reusing the existing entities, config and storage code, and avoids depending on an archived wrapper library.
**Libraries:** —

### phase-03-videos/TD-05

**Recommendation:** Client-driven completion endpoint — the client must ask the API to complete the multipart upload anyway (it has no storage credentials), so this single call is the natural, portable trigger; `jobId = videoId` makes a repeated completion request idempotent.
**Libraries:** —

### phase-03-videos/TD-06

**Recommendation:** Four states with bounded retries and `UnrecoverableError` for invalid media — it mirrors the lifecycle the phase requires, keeps guards simple, and uses BullMQ's built-in retry semantics so only genuine failures reach the terminal `failed` state.
**Libraries:** —

### phase-03-videos/TD-07

**Recommendation:** Random 11-char base64url ID in a unique column — it satisfies "curta e única" with database-enforced uniqueness, is not enumerable, and needs no new dependency.
**Libraries:** —

### phase-03-videos/TD-08

**Recommendation:** 302 redirect to presigned GET URLs — it delivers progressive streaming with HTTP range requests (206) directly from object storage as the architecture diagram prescribes, keeps the API out of the byte path, and reuses the same mechanism (with an attachment disposition) for download. HLS can be revisited if adaptive bitrate becomes a requirement.
**Libraries:** —

### phase-03-videos/TD-09

**Recommendation:** Server-computed fixed part size (100 MiB), 10 GiB cap, `video/*` allowlist and 1-hour re-signable part URLs — keeps the contract simple for the future frontend and puts all multipart arithmetic in one place on the server.
**Libraries:** —

### phase-03-videos/TD-10

**Recommendation:** Dual endpoint with an init container for bucket + CORS — it is the only option that keeps server-side connections on Compose service names (CLAUDE.md Docker Networking rule) while giving the client reachable presigned URLs, and it maps directly to S3 in production by changing env values only.
**Libraries:** —
**Revisions:**
- 2026-12-05 — CORS is configured server-wide via `MINIO_API_CORS_ALLOW_ORIGIN` on the storage service (community MinIO answers `PutBucketCors` with 501 Not Implemented and already exposes `ETag` by default); the init container only creates the bucket. Bucket-level CORS (`ExposeHeaders: ETag`) remains the production setting on AWS S3. Rationale: correction found during plan-build — the original prose assumed a bucket-CORS API that community MinIO does not implement.
- 2026-12-05 — The storage image is `pgsty/silo` (community-maintained, drop-in fork of the open-source MinIO server: same S3 API, env vars and `mc` client) pinned to `RELEASE.2026-09-16T00-00-00Z`, because upstream MinIO was archived and its `minio/minio` / `minio/mc` images are no longer pullable (Docker Hub removed, quay.io requires authentication). Rationale: the original assumption that `minio/minio` is available no longer holds; the S3-compatible contract of TD-02/TD-03/TD-08 is unchanged.
- 2026-12-05 — Env-key contract gains `QUEUE_PREFIX` (BullMQ key prefix, default `streamtube`); the test runner overrides it (`streamtube-test`) together with `S3_PUBLIC_ENDPOINT`. Rationale: found during plan-build — the `video-worker` container and the test suites share the same Redis, so without a separate prefix the real worker would consume jobs enqueued by tests, making queue tests non-deterministic.

### phase-03-videos/TD-11

**Recommendation:** Storage-native expiry with drafts kept for the owner — it reclaims the expensive bytes without new application code, and leaves draft deletion to the video-management phase where users can see and act on it.
**Libraries:** —

## Inherited Decisions Detail

### phase-01-configuracao-base/TD-01

**Recommendation:** Option A (@nestjs/config) — Official, core-team-maintained, guaranteed NestJS 11 compatibility. The `registerAs()` factory pattern solves the TypeORM CLI sharing problem.

**Libraries:** `@nestjs/config@^4.x`

### phase-01-configuracao-base/TD-02

**Recommendation:** Option A (Joi) — First-class integration with `@nestjs/config` via `validationSchema`, zero custom wiring, native string-to-number coercion.

**Libraries:** `joi@^17.x`

### phase-01-configuracao-base/TD-03

**Recommendation:** Option B (Namespaced/grouped with registerAs) — Clear file boundaries per domain, typed injection via `ConfigType<typeof xxxConfig>`, natural scalability.

**Libraries:** —

### phase-01-configuracao-base/TD-04

**Recommendation:** Option A (Shared registerAs factory) — `data-source.ts` imports the factory, calls `dotenv.config()`, then calls the factory. Zero duplication.

**Libraries:** `dotenv` (transitive via `@nestjs/config`)

### phase-02-auth/TD-02

**Recommendation:** Option A (@nestjs/passport). **Decision:** B (Custom guards with @nestjs/jwt only) — global JWT guard via `APP_GUARD`, `@Public()` opt-out.

**Libraries:** `@nestjs/jwt@^11.0.0`

### phase-02-auth/TD-06

**Recommendation:** Option A (class-validator + class-transformer) — documented NestJS approach; global `ValidationPipe`.

**Libraries:** `class-validator@^0.14.x`, `class-transformer@^0.5.x`

### phase-02-auth/TD-07

**Recommendation:** Option A (Custom Domain Exception Filter) — machine-readable `{ statusCode, error, message }` with domain error codes; services throw `DomainException` subclasses.

**Libraries:** —

### phase-02-auth/TD-08

**Recommendation:** Option A (@nestjs/throttler) — scoped to `AuthModule` via module-level guard, in-memory storage.

**Libraries:** `@nestjs/throttler@^6.x`

### openapi-docs-nestjs/TD-01

**Recommendation:** Option A (`@nestjs/swagger`) — CLI plugin with `classValidatorShim: true` infers request schemas from `class-validator` decorators.

**Libraries:** `@nestjs/swagger`

### openapi-docs-nestjs/TD-02

**Recommendation:** Option C (Runtime UI + exported `openapi.json`) — committed `nestjs-project/openapi.json` regenerated via `npm run openapi:export`; consumed by frontend codegen.

**Libraries:** —

### openapi-docs-nestjs/TD-03

**Recommendation:** Option B (Swagger UI only in dev/staging via env flag `SWAGGER_ENABLED`).

**Libraries:** —

## Inherited Conventions

- Backend config uses `@nestjs/config` with namespaced `registerAs(name, () => ({...}))` factories — one file per domain in `src/config/`. _(from phase 01)_
- Env variables are validated by the Joi schema in `src/config/env.validation.ts` (`allowUnknown: true`, `abortEarly: false`); `.env.example` lists every key with Compose-compatible defaults. _(from phase 01)_
- Config is injected via `ConfigType<typeof xxxConfig>` + `@Inject(xxxConfig.KEY)`; the same factory is importable as a plain function in non-DI contexts. _(from phase 01)_
- `TypeOrmModule.forRootAsync` with `autoLoadEntities: true`, `synchronize: false`; schema changes only via versioned migrations in `src/database/migrations/`. _(from phase 01)_
- Hosts in config/env always use Compose service names (`db`, `mailpit`), never `localhost`. _(from phase 01)_
- Every endpoint is protected by the global JWT guard; public routes opt out with `@Public()`; authenticated user read via `@CurrentUser()`. _(from phase 02)_
- Services throw `DomainException` subclasses (`src/common/exceptions/domain.exception.ts`); `DomainExceptionFilter` maps them to `{ statusCode, error, message }`. _(from phase 02)_
- Global `ValidationPipe` with `whitelist`, `forbidNonWhitelisted`, `transform`; validation errors → `VALIDATION_ERROR`. _(from phase 02)_
- Each user owns exactly one `Channel` (1:1, created at registration, `ChannelsModule`/`ChannelsService`). _(from phase 02)_
- Entities: explicit table name, UUID PK, `created_at`/`updated_at`, registered via `TypeOrmModule.forFeature` in the owning module. _(from phase 02)_
- Controllers carry `@ApiTags`, `@ApiOperation`, `@ApiResponse` per status, `ApiErrorEnvelope` for errors, `@ApiBearerAuth('access-token')` on protected routes; `openapi.json` regenerated after endpoint changes. _(from phase 02 / openapi-docs-nestjs)_
- Test suffixes: `*.spec.ts` (unit), `*.integration-spec.ts` (real DB/services), `test/*.e2e-spec.ts` (supertest); integration/e2e run `--runInBand`. _(from phase 02)_

## Inherited Deferred Capabilities

_No inherited deferred capabilities._ (Phase 02's deferred screens were delivered by the `phase-02-auth-frontend` slice.)

## Non-UI / Deferred Capabilities

_None._

## Testing Requirements

### nestjs-project

| Artifact type | Required layers |
|---------------|-----------------|
| Entity (`*.entity.ts`) | Integration: constraints, defaults, `select: false` |
| Service with branching + DB | Unit: branch logic (mock repo) + Integration: DB contract |
| Service with DB only (no branching) | Integration: DB contract |
| Service with configured lib (JWT, cache) | Unit: real lib with test config |
| Service with side-effect dep (email, storage) | Integration: real capture service (Mailpit) or local adapter |
| Module with configured imports | Unit: compilation test |
| Controller | E2E only — no unit tests |
| DTO | E2E: one validation wiring test per endpoint |
| Guard | E2E (+ Unit if complex internal logic) |
| Queue consumer / processor | Unit (mock deps) when it has business logic + Integration (real DB/storage) |

External systems (testing guide `references/external-systems.md`): PostgreSQL real (Docker); Message Queue real (Docker, e.g. BullMQ + Redis); Email via Mailpit; **Object Storage via local filesystem adapter** (S3 in production).
