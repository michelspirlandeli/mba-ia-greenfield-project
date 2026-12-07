---
kind: phase
name: phase-03-videos
test_specs_aware: true
sources_mtime:
  docs/phases/phase-03-videos/context.md: "2026-12-05T14:00:18-03:00"
  docs/phases/phase-03-videos/library-refs.md: "2026-12-05T14:00:18-03:00"
  docs/decisions/technical-decisions-phase-03-videos.md: "2026-12-05T14:00:18-03:00"
  docs/project-plan.md: "2026-12-05T11:16:18-03:00"
  docs/decisions/technical-decisions-openapi-docs-nestjs.md: "2026-12-05T11:16:18-03:00"
  docs/decisions/technical-decisions-phase-02-auth.md: "2026-12-05T11:16:18-03:00"
  docs/decisions/technical-decisions-phase-01-configuracao-base.md: "2026-12-05T11:16:18-03:00"
---

# Phase 03 — Upload e Processamento de Vídeos

## Objective

Deliver large-file video upload (up to 10GB) directly to S3-compatible object storage with automatic pre-registration as a draft, background processing by a dedicated FFmpeg worker fed by a real queue (duration/metadata extraction and thumbnail generation), a unique short URL per video, and streaming/download served from object storage — with storage, queue and worker running in Docker Compose alongside the API.

---

## Step Implementations

### SI-03.1 — Infraestrutura: dependências, configuração e serviços de storage e fila no Compose

**Description:** Instala as libs decididas, adiciona FFmpeg à imagem, sobe Redis e o storage S3-compatível (com criação do bucket) no Compose e cria os namespaces de configuração `storage` e `queue` — base para todos os SIs seguintes.

**Technical actions:**

1. Instalar `@nestjs/bullmq@^12.0.x`, `bullmq@^6.7.x`, `@aws-sdk/client-s3@^3.x`, `@aws-sdk/s3-request-presigner@^3.x` (per `phase-03-videos/TD-01`, `phase-03-videos/TD-03`) e adicionar o pacote `ffmpeg` ao `apt install` do `nestjs-project/Dockerfile.dev` (per `phase-03-videos/TD-04`)
2. Adicionar ao `nestjs-project/compose.yaml`: `redis` (`redis:7.4.12-alpine`, `--appendonly yes`, healthcheck `redis-cli ping`, volume), `minio` (`pgsty/silo:RELEASE.2026-09-16T00-00-00Z`, `server /data --console-address ":9001"`, portas 9000/9001, `MINIO_ROOT_USER`/`MINIO_ROOT_PASSWORD` = `S3_ACCESS_KEY`/`S3_SECRET_KEY`, `MINIO_API_CORS_ALLOW_ORIGIN`, `MINIO_API_STALE_UPLOADS_EXPIRY=24h`, healthcheck `mc ready local`, volume) e `minio-init` (mesma imagem, `mc alias set` + `mc mb --ignore-existing` do `S3_BUCKET`, `restart: "no"`); `nestjs-api` passa a depender de `redis` (healthy) e `minio-init` (completed_successfully) (per `phase-03-videos/TD-10`, `phase-03-videos/TD-11`)
3. Criar `src/config/storage.config.ts` (`registerAs('storage')`: `endpoint`, `publicEndpoint`, `region`, `accessKey`, `secretKey`, `bucket`) e `src/config/queue.config.ts` (`registerAs('queue')`: `redisHost`, `redisPort`, `prefix`); registrar em `ConfigModule.forRoot({ load })` do `AppModule` (inherited `phase-01-configuracao-base/TD-03`)
4. Estender `src/config/env.validation.ts` e `.env.example` com `S3_ENDPOINT` (uri, obrigatório), `S3_PUBLIC_ENDPOINT` (uri, obrigatório), `S3_REGION` (default `us-east-1`), `S3_ACCESS_KEY`/`S3_SECRET_KEY` (obrigatórios), `S3_BUCKET` (default `streamtube`), `REDIS_HOST` (default `redis`), `REDIS_PORT` (default `6379`), `QUEUE_PREFIX` (default `streamtube`) — hosts com nomes de serviço do Compose (per `phase-03-videos/TD-10`)
5. Criar `src/test/setup-env.ts` (sobrescreve `S3_PUBLIC_ENDPOINT` = `S3_ENDPOINT` e `QUEUE_PREFIX` = `streamtube-test`) e registrá-lo após `dotenv/config` em `setupFiles` do Jest unit (`package.json`) e e2e (`test/jest-e2e.json`); atualizar `.claude/skills/testing-guide-nestjs-project/references/external-systems.md` (Object Storage = serviço S3-compatível real do Compose; Message Queue = BullMQ + Redis) — resolução de IC-1

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `envValidationSchema` (novas chaves) | Integration: bootstrap falha sem `S3_ACCESS_KEY`; defaults aplicados | `src/config/env.validation.integration-spec.ts` |

**Dependencies:** none

**Acceptance criteria:**

- `docker compose up -d` deixa `db`, `redis` e `minio` com status `healthy` e `minio-init` encerrado com exit code 0
- O bucket `streamtube` existe no storage (`docker compose exec minio mc ls local/streamtube` retorna sem erro)
- `docker compose exec nestjs-api ffmpeg -version` e `ffprobe -version` executam com sucesso
- A aplicação não inicia quando `S3_ACCESS_KEY` está ausente (erro de validação Joi no bootstrap)
- A suíte existente continua verde após a mudança de infraestrutura

---

### SI-03.2 — StorageModule: cliente S3 com endpoints interno e público

**Description:** Encapsula todo o acesso ao object storage num módulo de infraestrutura reutilizável pela API e pelo worker — multipart presigned, leitura de partes, conclusão, presigned GET e escrita do thumbnail.

**Technical actions:**

1. Criar `src/storage/storage.constants.ts` (`PRESIGNED_URL_EXPIRES_IN = 3600`, tokens `S3_INTERNAL_CLIENT` / `S3_PUBLIC_CLIENT`) e `src/storage/storage.module.ts` com dois providers `S3Client` (`forcePathStyle: true`; `endpoint` = `storageConfig.endpoint` e `storageConfig.publicEndpoint`), exportando `StorageService` (per `phase-03-videos/TD-03`, `phase-03-videos/TD-10`)
2. Criar `src/storage/storage.service.ts` — multipart: `createMultipartUpload(key, contentType)`, `presignUploadPart(key, uploadId, partNumber)` (cliente público), `listUploadedParts(key, uploadId)` (paginando `ListParts`), `completeMultipartUpload(key, uploadId, parts)`, `abortMultipartUpload(key, uploadId)` (per `phase-03-videos/TD-02`)
3. Em `StorageService`: `getObjectSize(key)` (`HeadObject`), `deleteObject(key)`, `putObject(key, body, contentType)`, `presignGetObject(key, { downloadFileName? })` (cliente público; `ResponseContentDisposition: attachment` quando há `downloadFileName`) e `presignInternalGetObject(key)` (cliente interno, para FFmpeg) (per `phase-03-videos/TD-08`)
4. Criar `src/storage/storage.errors.ts` — `StorageUploadRejectedError` (erros S3 `InvalidPart`, `InvalidPartOrder`, `NoSuchUpload`, `EntityTooSmall` em `completeMultipartUpload`); demais erros propagam sem captura (regra de services)

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `StorageService` | Integration (storage real do Compose): multipart com 2 partes (5 MiB + 1 KiB) enviadas via `fetch` PUT nas URLs presigned → complete → tamanho; `listUploadedParts`; ETag inválido → `StorageUploadRejectedError`; presigned GET com `Range` → 206; download com `Content-Disposition: attachment`; `putObject` + GET interno | `src/storage/storage.service.integration-spec.ts` |
| `StorageModule` | Unit: compilation | `src/storage/storage.module.spec.ts` |

**Dependencies:** SI-03.1 — config `storage`, serviço `minio` e bucket precisam existir

**Acceptance criteria:**

- Um arquivo enviado em 2 partes diretamente ao storage pelas URLs presigned é montado com o tamanho exato após `completeMultipartUpload`
- `completeMultipartUpload` com um ETag que não corresponde à parte lança `StorageUploadRejectedError`
- Um GET na URL presigned com `Range: bytes=0-9` retorna `206 Partial Content` com exatamente 10 bytes
- A URL de download presigned retorna `Content-Disposition: attachment; filename="..."`
- URLs entregues ao cliente usam o host de `S3_PUBLIC_ENDPOINT`; operações server-side usam `S3_ENDPOINT`

---

### SI-03.3 — Entidade Video, migration CreateVideos e relação com Channel

**Description:** Cria a tabela `videos` ligada ao canal, com o ciclo de status, a URL única e as chaves de storage — e expõe no `ChannelsService` a busca do canal do usuário que o módulo de vídeos vai consumir.

**Technical actions:**

1. Criar `src/videos/videos.constants.ts` (`VideoStatus` = `draft | processing | ready | failed` como `as const` + type) e `src/videos/entities/video.entity.ts` conforme `### Data Model → Video` (`@Entity('videos')`, enum `videos_status_enum`, `bigint` com transformer para `number`, `jsonb` para `metadata`, `@ManyToOne(() => Channel)` via `channel_id`) (per `phase-03-videos/TD-06`, `phase-03-videos/TD-07`)
2. Adicionar `@OneToMany(() => Video, (video) => video.channel) videos` em `Channel` e `ChannelsService.findByUserId(userId): Promise<Channel | null>` em `src/channels/channels.service.ts`
3. Criar `src/videos/videos.module.ts` com `TypeOrmModule.forFeature([Video])` e importá-lo no `AppModule`
4. Gerar `src/database/migrations/<timestamp>-CreateVideos.ts` via `npm run migration:generate` (revisar enum, índice único de `slug`, índice de `channel_id`, FK e `down` reverso)
5. Atualizar `cleanAllTables` em `src/test/create-test-data-source.ts` (apagar `videos` antes de `channels`) e `src/database/migrations.integration-spec.ts` (3 migrations, tabela `videos`)

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `Video` | Integration: `slug` único, `status` default `draft`, FK `channel_id`, `size_bytes` > 2³¹ lido como `number`, `metadata` jsonb | `src/videos/entities/video.entity.integration-spec.ts` |
| `CreateVideos` migration | Integration: aplica e reverte criando/removendo `videos` | `src/database/migrations.integration-spec.ts` |
| `ChannelsService.findByUserId` | Integration: retorna o canal do usuário; `null` para usuário sem canal | `src/channels/channels.service.integration-spec.ts` |

**Dependencies:** none

**Acceptance criteria:**

- `npm run migration:run` cria a tabela `videos` com o enum `videos_status_enum` e `npm run migration:revert` a remove sem deixar resíduos
- Inserir dois vídeos com o mesmo `slug` falha com violação de unicidade
- Um vídeo recém-inserido sem `status` explícito fica com `status = 'draft'`
- Um vídeo com `size_bytes = 10737418240` é lido de volta como o número `10737418240`
- Inserir um vídeo com `channel_id` inexistente falha com violação de FK

---

### SI-03.4 — Fila de processamento: conexão BullMQ e producer do job `process-video`

**Description:** Conecta a aplicação ao Redis via BullMQ e cria o producer do job `process-video` com as opções de entrega definidas em `### Events/Messages` — o lado API da fila.

**Technical actions:**

1. Criar `src/video-processing/video-processing.constants.ts` — `VIDEO_PROCESSING_QUEUE = 'video-processing'`, `PROCESS_VIDEO_JOB = 'process-video'`, `PROCESS_VIDEO_JOB_OPTIONS` (`attempts: 3`, `backoff: { type: 'exponential', delay: 5000 }`, `removeOnComplete: true`, `removeOnFail: { count: 1000 }`), `processVideoJobId(videoId)` → `video-{videoId}` e o tipo `ProcessVideoJobData` (per `phase-03-videos/TD-05`, `phase-03-videos/TD-06`)
2. Criar `src/queue/bull-root.factory.ts` — `buildBullRootOptions(queueConfig)` (`connection` host/port, `prefix`), reutilizável pela API e pelo worker; registrar `BullModule.forRootAsync({ inject: [queueConfig.KEY], useFactory })` no `AppModule` (per `phase-03-videos/TD-01`)
3. Criar `src/video-processing/video-processing.producer.ts` — `VideoProcessingProducer.enqueue(videoId): Promise<void>` com `@InjectQueue(VIDEO_PROCESSING_QUEUE)` e `jobId` determinístico
4. Criar `src/video-processing/video-processing.module.ts` — `BullModule.registerQueue({ name: VIDEO_PROCESSING_QUEUE })`, provider e export de `VideoProcessingProducer`

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `VideoProcessingProducer` | Integration (Redis real): job `process-video` enfileirado com payload `{ videoId }` e opções; `enqueue` repetido não duplica o job | `src/video-processing/video-processing.producer.integration-spec.ts` |
| `VideoProcessingModule` | Unit: compilation | `src/video-processing/video-processing.module.spec.ts` |

**Dependencies:** SI-03.1 — config `queue` e serviço `redis`

**Acceptance criteria:**

- Após `enqueue(videoId)`, a fila `video-processing` contém exatamente um job `process-video` com id `video-{videoId}`, payload `{ "videoId": "<uuid>" }`, `attempts = 3` e backoff exponencial de 5000 ms
- Chamar `enqueue` duas vezes para o mesmo vídeo mantém um único job na fila
- Jobs são gravados sob o prefixo de `QUEUE_PREFIX` (testes usam `streamtube-test`, isolados do worker do Compose)

---

### SI-03.5 — Pré-cadastro do vídeo como rascunho e sessão de upload multipart

**Description:** Entrega `POST /videos`, `GET /videos/{id}/upload` e `POST /videos/{id}/upload/part-urls`: o vídeo nasce `draft` com URL única e o cliente recebe as URLs presigned para enviar as partes direto ao storage, podendo retomar o envio.

**Technical actions:**

1. Criar `src/videos/videos.util.ts` — `generateVideoSlug()` (`randomBytes(8).toString('base64url')`, 11 chars) e `computePartCount(fileSize)` com `UPLOAD_PART_SIZE = 104857600` e `MAX_VIDEO_SIZE = 10737418240` em `videos.constants.ts` (per `phase-03-videos/TD-07`, `phase-03-videos/TD-09`); criar `src/videos/exceptions/video.exceptions.ts` com as exceções de `### Error Catalog` estendendo `DomainException`
2. Criar `src/videos/videos.service.ts` — `initiateUpload(userId, dto)`: resolve o canal (`ChannelsService.findByUserId`), gera `id` (`randomUUID`) e `storage_key = videos/{id}/original`, cria o multipart, insere a linha `draft` com `upload_id` (regera `slug` em violação de unicidade, até 5 tentativas; aborta o multipart se o insert falhar) e assina as `partCount` URLs (per `phase-03-videos/TD-02`, `phase-03-videos/TD-03`)
3. Em `VideosService`: `getUploadSession(userId, videoId)` (dono ou `VIDEO_NOT_FOUND`; `uploadedParts` via `StorageService.listUploadedParts` apenas em `draft`) e `signUploadParts(userId, videoId, partNumbers)` (`VIDEO_NOT_IN_DRAFT`, `INVALID_PART_NUMBER`)
4. Criar DTOs em `src/videos/dto/`: `create-video.dto.ts`, `sign-upload-parts.dto.ts` (request, só `class-validator`) e `upload-session.dto.ts`, `upload-part-url.dto.ts`, `initiated-upload.dto.ts` (response, com `@ApiProperty`) conforme `### API Contracts`
5. Criar `src/videos/videos.controller.ts` (`@ApiTags('videos')`, `@SkipThrottle()`, `@ApiBearerAuth('access-token')`) com `POST /videos` (201), `GET /videos/:id/upload` e `POST /videos/:id/upload/part-urls` (200), `ParseUUIDPipe`; `VideosModule` importa `ChannelsModule` e `StorageModule`

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `generateVideoSlug`, `computePartCount` | Unit: 11 chars base64url; 10 GiB → 103 partes; 1 byte → 1 parte | `src/videos/videos.util.spec.ts` |
| `VideosService` (iniciação/sessão) | Unit: retry de slug em colisão; não-dono → `VideoNotFoundException`; não-draft → `VideoNotInDraftException`; parte > `partCount` → `InvalidPartNumberException`; abort do multipart quando o insert falha | `src/videos/videos.service.spec.ts` |
| `VideosService` (iniciação/sessão) | Integration (DB + storage reais): linha `draft` persistida com canal, `slug`, `storage_key`, `upload_id`; `uploadedParts` reflete parte enviada | `src/videos/videos.service.integration-spec.ts` |
| `VideosModule` | Unit: compilation | `src/videos/videos.module.spec.ts` |
| `VideosController` + DTOs | E2E: 201 com 103 URLs para 10 GiB; 400 para 10 GiB + 1 byte e `contentType` não-vídeo; 401 anônimo; 404 para vídeo de outro usuário; `part-urls` 200/400/409 | `test/videos-upload.e2e-spec.ts` |

**Dependencies:** SI-03.2 — `StorageService`; SI-03.3 — entidade `Video` e `ChannelsService.findByUserId`

**Acceptance criteria:**

- `POST /videos` autenticado com `fileSize = 10737418240` retorna `201` com `status: "draft"`, `slug` de 11 caracteres, `partSize = 104857600`, `partCount = 103` e 103 URLs presigned — nenhum byte do arquivo trafega pela API
- Após `POST /videos`, existe uma linha em `videos` com `status = 'draft'`, `channel_id` do canal do usuário e `upload_id` preenchido
- `POST /videos` com `fileSize = 10737418241` ou `contentType = "image/png"` retorna `400` com `error: "VALIDATION_ERROR"`; sem token retorna `401`
- `GET /videos/{id}/upload` lista as partes já enviadas ao storage, permitindo retomar o upload; para vídeo de outro usuário retorna `404 VIDEO_NOT_FOUND`
- `POST /videos/{id}/upload/part-urls` com número de parte maior que `partCount` retorna `400 INVALID_PART_NUMBER`

---

### SI-03.6 — Conclusão do upload e disparo automático do processamento

**Description:** Entrega `POST /videos/{id}/upload/complete`: conclui o multipart no storage, aplica o teto de 10 GiB, move o vídeo para `processing` e enfileira o job — o gatilho do processamento automático.

**Technical actions:**

1. Em `VideosService`, implementar `completeUpload(userId, videoId, parts)`: em `draft` → `StorageService.completeMultipartUpload` (`StorageUploadRejectedError` → `UploadIncompleteException`), `getObjectSize`; acima de `MAX_VIDEO_SIZE` → `deleteObject`, status `failed` e `FileTooLargeException`; senão transição condicional `draft → processing` (`size_bytes` real, `upload_id = null`) e `VideoProcessingProducer.enqueue` (per `phase-03-videos/TD-05`, `phase-03-videos/TD-09`)
2. No mesmo método: `processing` → reenfileira (dedup por `jobId`) e retorna o estado atual; `ready`/`failed` → `VideoNotInDraftException` (per `phase-03-videos/TD-06`)
3. Criar `src/videos/dto/complete-upload.dto.ts` (`parts` com `@ValidateNested` + `@Type`, 1–10000 itens) e `src/videos/dto/video-status.dto.ts` (response `{ id, slug, status }`)
4. Adicionar `POST /videos/:id/upload/complete` (200) ao `VideosController` com decorators OpenAPI e importar `VideoProcessingModule` no `VideosModule`

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `VideosService.completeUpload` | Unit: draft → processing + enqueue; processing → só reenfileira; ready/failed → 409; objeto > 10 GiB → delete + failed + `FileTooLargeException`; rejeição do storage → `UploadIncompleteException` | `src/videos/videos.service.spec.ts` |
| `VideosService.completeUpload` | Integration (DB + storage + Redis reais): parte enviada via URL presigned → status `processing`, `upload_id` nulo, `size_bytes` real e job na fila | `src/videos/videos.service.integration-spec.ts` |
| `VideosController` (complete) + DTO | E2E: fluxo create → PUT da parte na URL presigned → complete 200 `processing`; complete repetido 200; ETag errado 400 `UPLOAD_INCOMPLETE`; body inválido 400 | `test/videos-upload.e2e-spec.ts` |

**Dependencies:** SI-03.4 — `VideoProcessingProducer`; SI-03.5 — vídeo `draft` e sessão de upload

**Acceptance criteria:**

- Após enviar todas as partes ao storage, `POST /videos/{id}/upload/complete` com os ETags retorna `200` com `status: "processing"`; no banco o vídeo fica `processing` com `upload_id` nulo e `size_bytes` igual ao tamanho armazenado
- A conclusão enfileira exatamente um job `process-video` para o vídeo, mesmo que o endpoint seja chamado duas vezes
- `complete` com um ETag que não corresponde a uma parte enviada retorna `400 UPLOAD_INCOMPLETE` e o vídeo permanece `draft`
- `complete` em vídeo `ready` ou `failed` retorna `409 VIDEO_NOT_IN_DRAFT`

---

### SI-03.7 — MediaService: extração de metadados e thumbnail com ffprobe/FFmpeg

**Description:** Isola a integração com os binários do sistema — ffprobe para duração/metadados e FFmpeg para capturar um frame como JPEG — lendo o vídeo por URL (range requests), sem baixar o arquivo inteiro.

**Technical actions:**

1. Criar `src/video-worker/media/ffprobe.parser.ts` — função pura `parseProbeOutput(json)` → `{ durationSeconds, hasVideoStream, metadata: { width, height, videoCodec, audioCodec, bitRate, frameRate, formatName } }` (frame rate a partir de `avg_frame_rate` `"30/1"`)
2. Criar `src/video-worker/media/media.errors.ts` — `InvalidMediaError` (sem stream de vídeo / ffprobe rejeita a entrada) e `MediaToolError` (falha do processo: timeout, exit code inesperado) — este último é transitório e permite retry
3. Criar `src/video-worker/media/media.service.ts` — `MediaService.probe(input)` (`spawn('ffprobe', ['-v','error','-print_format','json','-show_format','-show_streams', input])`, sem shell, com timeout) e `extractThumbnail(input, atSeconds)` (`spawn('ffmpeg', ['-ss', t, '-i', input, '-frames:v','1','-vf','scale=640:-2','-f','image2','-c:v','mjpeg','pipe:1'])` → `Buffer`) (per `phase-03-videos/TD-04`)
4. Criar `src/test/video-fixtures.ts` — gera um MP4 de teste (2 s, 320x240, vídeo `testsrc` + áudio `sine`) via `ffmpeg -f lavfi` em `os.tmpdir()`, e um arquivo de bytes aleatórios como mídia inválida

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `parseProbeOutput` | Unit: duração, dimensões, codecs, frame rate fracionário, ausência de stream de vídeo, campos ausentes → `null` | `src/video-worker/media/ffprobe.parser.spec.ts` |
| `MediaService` | Integration (FFmpeg real): fixture de 2 s → `durationSeconds ≈ 2`, `320x240`, codecs; thumbnail começa com o magic JPEG `FF D8`; bytes aleatórios → `InvalidMediaError` | `src/video-worker/media/media.service.integration-spec.ts` |

**Dependencies:** SI-03.1 — FFmpeg instalado na imagem

**Acceptance criteria:**

- `probe` de um MP4 válido de 2 s retorna `durationSeconds` entre 1.9 e 2.1, `width = 320`, `height = 240` e o codec de vídeo
- `extractThumbnail` retorna um buffer JPEG não vazio (inicia com `0xFF 0xD8`)
- `probe` de um arquivo que não é vídeo lança `InvalidMediaError`
- Os binários são executados sem shell (argumentos passados como array), sem risco de injeção pela URL/arquivo

---

### SI-03.8 — Video worker: consumo da fila, processamento e política de falha

**Description:** Entrega o processo separado que consome `process-video`: extrai duração/metadados, gera e armazena o thumbnail, e leva o vídeo a `ready` ou `failed` conforme a política de retries — rodando no container `video-worker` do Compose.

**Technical actions:**

1. Em `VideosService`, adicionar `findById(videoId)`, `markReady(videoId, { durationSeconds, metadata, thumbnailKey })` e `markFailed(videoId, reason)` — transições condicionais a partir de `processing` (per `phase-03-videos/TD-06`)
2. Criar `src/video-worker/video-processing.service.ts` — `process(videoId, { attemptsMade, maxAttempts })` conforme `### Events/Messages → Processing steps` (pula se ausente/não-`processing`; `presignInternalGetObject` → `MediaService.probe`/`extractThumbnail` → `StorageService.putObject('thumbnails/{id}.jpg')` → `markReady`); `InvalidMediaError` → `markFailed` + `UnrecoverableError`; outros erros → `markFailed` só na última tentativa e relança (per `phase-03-videos/TD-04`, `phase-03-videos/TD-06`)
3. Criar `src/video-worker/video-processing.consumer.ts` (`@Processor(VIDEO_PROCESSING_QUEUE)` estendendo `WorkerHost`, delega com `job.attemptsMade`/`job.opts.attempts`) e extrair `src/database/typeorm-options.factory.ts` (`buildTypeOrmOptions(dbConfig)`) usado pelo `AppModule` e pelo worker — conexão definida num único lugar (inherited `phase-01-configuracao-base/TD-04`)
4. Criar `src/video-worker/video-worker.module.ts` (ConfigModule com os mesmos `load` + Joi, `TypeOrmModule.forRootAsync`, `BullModule.forRootAsync(buildBullRootOptions)`, `BullModule.registerQueue`, `VideosModule`, `StorageModule`; providers `MediaService`, `VideoProcessingService`, `VideoProcessingConsumer`) e `src/worker.ts` (`NestFactory.createApplicationContext`, `enableShutdownHooks`) + scripts `start:worker` (`ts-node --transpile-only src/worker.ts`) e `start:worker:prod` (`node dist/worker`)
5. Adicionar o serviço `video-worker` ao `compose.yaml` (build `Dockerfile.dev`, `command: npm run start:worker`, depende de `db`/`redis` healthy e `minio-init` concluído, `restart: unless-stopped`) (per `phase-03-videos/TD-04`)

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `VideoProcessingService` | Unit: pula vídeo ausente/não-`processing`; sucesso → `markReady` com `thumbnails/{id}.jpg`; `InvalidMediaError` → `markFailed` + `UnrecoverableError`; erro transitório antes da última tentativa → relança sem `markFailed`; última tentativa → `markFailed` + relança | `src/video-worker/video-processing.service.spec.ts` |
| `VideoProcessingService` | Integration (DB + storage + FFmpeg reais): fixture no storage + vídeo `processing` → `ready` com `duration_seconds`, `metadata` e objeto do thumbnail existente; bytes inválidos → `failed` com `failure_reason` | `src/video-worker/video-processing.service.integration-spec.ts` |
| `VideosService.markReady/markFailed` | Integration: transição só ocorre a partir de `processing` | `src/videos/videos.service.integration-spec.ts` |
| `VideoWorkerModule` | Unit: compilation | `src/video-worker/video-worker.module.spec.ts` |

**Dependencies:** SI-03.6 — vídeos chegam a `processing` com job enfileirado; SI-03.7 — `MediaService`

**Acceptance criteria:**

- `docker compose up -d` mantém o container `video-worker` em execução e seu log indica o consumo da fila `video-processing`
- Um vídeo válido em `processing` processado pelo worker fica `ready` com `duration_seconds` > 0, `metadata.width`/`height` preenchidos e o objeto `thumbnails/{id}.jpg` presente no storage
- Um arquivo que não é vídeo leva o registro a `failed` com `failure_reason` preenchido, sem novas tentativas
- Uma falha transitória mantém o vídeo em `processing` até a 3ª tentativa; esgotadas as tentativas, o vídeo fica `failed`
- Reprocessar um job de um vídeo já `ready` não altera o registro (consumer idempotente)

---

### SI-03.9 — Acesso público: metadados, streaming, download e thumbnail pela URL única

**Description:** Entrega `GET /videos/{slug}`, `/stream`, `/download` e `/thumbnail` como rotas públicas: a API só resolve a URL única e redireciona (302) para URLs presigned, e o storage serve os bytes com suporte a `Range`.

**Technical actions:**

1. Em `VideosService`: `findReadyBySlug(slug)` (carrega `channel`; slug fora de `^[A-Za-z0-9_-]{11}$` ou vídeo não-`ready` → `VideoNotFoundException`, per AMB-1), `getStreamUrl(slug)`, `getDownloadUrl(slug)` e `getThumbnailUrl(slug)` via `StorageService.presignGetObject` (per `phase-03-videos/TD-08`)
2. Adicionar `toContentDispositionFileName(name)` em `src/videos/videos.util.ts` (ASCII imprimível, sem aspas/barras invertidas, fallback `video`) usado no download
3. Criar `src/videos/dto/public-video.dto.ts` (response com `@ApiProperty`, incluindo `channel: { nickname, name }`) conforme `### API Contracts → GET /videos/{slug}`
4. Adicionar ao `VideosController` as rotas `@Public()` `GET /videos/:slug` e `GET /videos/:slug/{stream|download|thumbnail}` com `@Redirect()` (302) e `@Header('Cache-Control', 'no-store')`, sem `@ApiBearerAuth`

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| `toContentDispositionFileName` | Unit: remove aspas/controle/não-ASCII; fallback | `src/videos/videos.util.spec.ts` |
| `VideosService` (leitura pública) | Unit: não-`ready` e slug malformado → `VideoNotFoundException`; download assina com `attachment` | `src/videos/videos.service.spec.ts` |
| `VideosController` (rotas públicas) | E2E (vídeo `ready` semeado + objeto real no storage): metadados anônimos 200; `stream` 302 → GET com `Range: bytes=0-99` no `Location` → 206 + `Content-Range`; `download` 302 → `Content-Disposition: attachment`; `thumbnail` 302 → `image/jpeg`; vídeo `draft` → 404 | `test/videos-playback.e2e-spec.ts` |

**Dependencies:** SI-03.5 — `VideosService`/`VideosController`; SI-03.2 — presigned GET

**Acceptance criteria:**

- `GET /videos/{slug}` sem autenticação retorna `200` com título, duração, metadados e canal de um vídeo `ready`
- `GET /videos/{slug}/stream` retorna `302`; a URL do `Location` responde a `Range: bytes=0-99` com `206 Partial Content` e 100 bytes — reprodução sem download completo
- `GET /videos/{slug}/download` retorna `302` para uma URL cuja resposta traz `Content-Disposition: attachment; filename="<nome original>"`
- `GET /videos/{slug}/thumbnail` retorna `302` para o JPEG gerado pelo worker
- Qualquer dessas rotas para um vídeo `draft`, `processing` ou `failed`, ou para um slug inexistente, retorna `404 VIDEO_NOT_FOUND`

---

### SI-03.10 — Pipeline ponta a ponta, contrato OpenAPI e documentação de IA

**Description:** Prova o fluxo completo upload → fila → worker → streaming com infraestrutura real, publica o contrato atualizado e alinha `CLAUDE.md`/diagrama ao estado real do código.

**Technical actions:**

1. Criar `test/video-pipeline.e2e-spec.ts` — registro/login → `POST /videos` com o fixture → `PUT` da parte na URL presigned → `complete` → `VideoWorkerModule` iniciado no próprio processo de teste (mesmo Redis/DB/storage, prefixo de teste) → polling em `GET /videos/{id}/upload` até `ready` → metadados, `stream` com `Range` e `thumbnail`; e o caminho de falha com bytes inválidos → `failed`
2. Regenerar `nestjs-project/openapi.json` (`npm run openapi:export`) e adicionar as requisições de vídeo em `nestjs-project/api.http` (inherited `openapi-docs-nestjs/TD-02`)
3. Atualizar `nestjs-project/CLAUDE.md` (serviços `redis`, `minio`, `minio-init`, `video-worker`; checks de prontidão; comandos do worker; endpoint público vs interno do storage; overrides de teste) e o `CLAUDE.md` raiz (fila = BullMQ/Redis, seção de vídeos com módulos, endpoints, worker e storage); trocar "Message Queue (TBD)" em `docs/diagrams/software-arch.mermaid`
4. Smoke manual com o container `video-worker` do Compose: upload real via API/presigned → vídeo `ready` processado pelo worker do Compose (registrado em `progress.md`)

**Tests:**

| Artifact | Layer | Test file |
|----------|-------|-----------|
| Pipeline upload → fila → worker → streaming | E2E (Postgres, Redis, storage e FFmpeg reais): vídeo válido chega a `ready` com duração/thumbnail e é reproduzível com `Range`; vídeo inválido chega a `failed` | `test/video-pipeline.e2e-spec.ts` |
| `openapi.json` export | Integration: export inclui as rotas `/videos` (suíte existente) | `src/openapi-export.integration-spec.ts` |

**Dependencies:** SI-03.6, SI-03.8, SI-03.9 — todas as etapas do pipeline

**Acceptance criteria:**

- O e2e do pipeline leva um MP4 real de `draft` a `ready` passando pela fila e pelo worker, sem bytes de vídeo atravessando a API, e o vídeo processado responde a `Range` com `206`
- Um upload com bytes inválidos termina em `failed` com `failure_reason` no banco
- `openapi.json` contém todas as rotas de `### API Contracts` com os códigos de resposta documentados
- `CLAUDE.md` (raiz e `nestjs-project/`) descreve apenas arquivos, serviços e comandos existentes após a fase
- Com `docker compose up -d`, um upload feito pela API é processado pelo container `video-worker` até `ready`

---

## Technical Specifications

### Data Model

#### Video

| Field | Type | Constraints | Notes |
|-------|------|-------------|-------|
| id | uuid | PK, generated | Also the storage key prefix (per `phase-03-videos/TD-03`) |
| channel_id | uuid | FK → channels.id, not null | Owning channel (each user has exactly one channel — inherited phase 02) |
| slug | varchar(11) | unique, not null | Public unique URL identifier: 8 random bytes → base64url (per `phase-03-videos/TD-07`) |
| title | varchar(100) | not null | Provided by the client at pre-registration (AMB-3) |
| status | enum `videos_status_enum` | not null, default `'draft'`, values `'draft'`, `'processing'`, `'ready'`, `'failed'` | Processing lifecycle only; Fase 04 adds publication separately (AMB-2, per `phase-03-videos/TD-06`) |
| original_file_name | varchar(255) | not null | Used as the download filename |
| content_type | varchar(100) | not null | `video/*` declared by the client (per `phase-03-videos/TD-09`) |
| size_bytes | bigint | not null | Declared at pre-registration; replaced by the stored object size at completion. Mapped to `number` via a column transformer (10 GiB < `Number.MAX_SAFE_INTEGER`) |
| storage_key | varchar(255) | not null | `videos/{id}/original` (per `phase-03-videos/TD-03`) |
| upload_id | varchar(255) | nullable | S3 multipart `UploadId`; set at pre-registration, cleared (`null`) when the upload completes |
| thumbnail_key | varchar(255) | nullable | `thumbnails/{id}.jpg`, set by the worker (per `phase-03-videos/TD-03`) |
| duration_seconds | double precision | nullable | From ffprobe `format.duration` |
| metadata | jsonb | nullable | `{ width, height, videoCodec, audioCodec, bitRate, frameRate, formatName }` from ffprobe |
| failure_reason | text | nullable | Last processing error message when `status = 'failed'` (per `phase-03-videos/TD-06`) |
| created_at | timestamp | not null, auto-generated | `@CreateDateColumn` |
| updated_at | timestamp | not null, auto-generated | `@UpdateDateColumn` |

**Relations:** `Video` → `Channel` (many-to-one via `channel_id`); `Channel` → `Video` (one-to-many, `videos`) — both sides declared per entity rules.
**Indexes:** unique on `slug`; index on `channel_id` (FK lookups).
**Migration:** `src/database/migrations/<timestamp>-CreateVideos.ts` — creates `videos_status_enum`, table `videos`, indexes and FK `videos.channel_id → channels.id` (`ON DELETE NO ACTION`, matching phase 02 FKs); `down` drops them in reverse order.

#### Status lifecycle (per `phase-03-videos/TD-06`)

| From | To | Actor | Trigger |
|------|----|-------|---------|
| — | `draft` | API (`VideosService.initiateUpload`) | `POST /videos` — row + multipart upload created |
| `draft` | `processing` | API (`VideosService.completeUpload`) | `POST /videos/{id}/upload/complete` — multipart completed, job enqueued |
| `draft` | `failed` | API (`VideosService.completeUpload`) | Completed object exceeds 10 GiB (object deleted) |
| `processing` | `ready` | Worker (`VideoProcessingService`) | ffprobe + thumbnail stored |
| `processing` | `failed` | Worker (`VideoProcessingService`) | Invalid media (`UnrecoverableError`, no retry) or last of 3 attempts failed |

Transitions out of `draft`/`processing` are conditional updates (`UPDATE ... WHERE id = $1 AND status = $expected`) so concurrent requests/jobs cannot apply the same transition twice.

#### Object storage layout (per `phase-03-videos/TD-03`, `phase-03-videos/TD-10`)

| Item | Value |
|------|-------|
| Bucket | `S3_BUCKET` (`streamtube`), single private bucket, created by the `minio-init` Compose service |
| Original video key | `videos/{videoId}/original` |
| Thumbnail key | `thumbnails/{videoId}.jpg` (JPEG, `image/jpeg`) |
| Server-side endpoint | `S3_ENDPOINT` (`http://minio:9000` — Compose service name) |
| Client-facing signing endpoint | `S3_PUBLIC_ENDPOINT` (`http://localhost:9000` in dev; inside the test runner it is overridden to `S3_ENDPOINT`) |
| CORS | Server-wide `MINIO_API_CORS_ALLOW_ORIGIN` on the storage service; `ETag` exposed by default (TD-10 revision) |
| Incomplete multipart expiry | `MINIO_API_STALE_UPLOADS_EXPIRY=24h` (per `phase-03-videos/TD-11`) |

### API Contracts

All error bodies follow the inherited envelope `{ statusCode, error, message }` (phase-02-auth/TD-07). Presigned URLs are signed by the client-facing S3 client (`S3_PUBLIC_ENDPOINT`) and expire after 3600 s (per `phase-03-videos/TD-09`). No video bytes pass through the API in any endpoint (per `phase-03-videos/TD-02`, `phase-03-videos/TD-08`).

#### POST /videos (SI-03.5)

Pre-registers the video as `draft` and starts the multipart upload.

**Request headers:**
- Authorization: Bearer {access_token}
- Content-Type: application/json

**Request body:**
- title: string, required — 1–100 characters
- fileName: string, required — 1–255 characters
- fileSize: integer, required — bytes, min 1, max 10737418240 (10 GiB)
- contentType: string, required — must match `^video\/[\w.+-]+$`

**Response 201:**
- id: string (uuid)
- slug: string (11 chars, base64url)
- status: `"draft"`
- partSize: integer — 104857600 (100 MiB)
- partCount: integer — `ceil(fileSize / partSize)` (≤ 103 for 10 GiB)
- parts: array of `{ partNumber: integer, url: string }` — one presigned `PUT` URL per part (1..partCount)
- expiresIn: integer — 3600 (seconds)

**Error responses:**
- 401 Unauthorized: missing/invalid access token
- 400 VALIDATION_ERROR: body fails validation (e.g., `fileSize` > 10737418240, non-`video/*` contentType)

---

#### GET /videos/{id}/upload (SI-03.5)

Owner view of the upload session/state (resume + status polling). `id` is the video UUID.

**Request headers:**
- Authorization: Bearer {access_token}

**Response 200:**
- id: string (uuid)
- slug: string
- status: `"draft" | "processing" | "ready" | "failed"`
- partSize: integer
- partCount: integer
- uploadedParts: array of `{ partNumber: integer, etag: string, size: integer }` — parts already stored (S3 `ListParts`); empty array when `status != "draft"`
- failureReason: string | null

**Error responses:**
- 401 Unauthorized
- 400 VALIDATION_ERROR: `id` is not a UUID
- 404 VIDEO_NOT_FOUND: video does not exist or does not belong to the caller's channel

---

#### POST /videos/{id}/upload/part-urls (SI-03.5)

Re-signs part URLs (expired URLs or resume after connection loss).

**Request headers:**
- Authorization: Bearer {access_token}
- Content-Type: application/json

**Request body:**
- partNumbers: integer[], required — 1..100 items, each between 1 and the video's `partCount`

**Response 200:**
- parts: array of `{ partNumber: integer, url: string }`
- expiresIn: integer — 3600

**Error responses:**
- 401 Unauthorized
- 400 VALIDATION_ERROR: invalid body or `id`
- 400 INVALID_PART_NUMBER: a part number is greater than the video's `partCount`
- 404 VIDEO_NOT_FOUND: video does not exist or is not owned by the caller
- 409 VIDEO_NOT_IN_DRAFT: the upload was already completed

---

#### POST /videos/{id}/upload/complete (SI-03.6)

Completes the multipart upload and triggers processing (per `phase-03-videos/TD-05`).

**Request headers:**
- Authorization: Bearer {access_token}
- Content-Type: application/json

**Request body:**
- parts: array, required, 1..10000 items, each `{ partNumber: integer (1..10000), etag: string (non-empty) }` — ETags returned by the storage for each `PUT`

**Response 200:**
- id: string (uuid)
- slug: string
- status: `"processing"`

**Behavior:**
- `draft` → completes the multipart upload, reads the stored object size (`HeadObject`); if size > 10737418240 the object is deleted, the video becomes `failed` and 400 FILE_TOO_LARGE is returned; otherwise `size_bytes` is updated, `upload_id` cleared, status → `processing`, job `process-video` enqueued.
- `processing` → idempotent: re-enqueues with the same `jobId` (deduplicated by BullMQ) and returns 200.
- `ready` / `failed` → 409 VIDEO_NOT_IN_DRAFT.

**Error responses:**
- 401 Unauthorized
- 400 VALIDATION_ERROR: invalid body or `id`
- 400 UPLOAD_INCOMPLETE: the storage rejected completion (missing/invalid part or ETag)
- 400 FILE_TOO_LARGE: stored object exceeds 10 GiB
- 404 VIDEO_NOT_FOUND
- 409 VIDEO_NOT_IN_DRAFT

---

#### GET /videos/{slug} (SI-03.9)

Public metadata of a processed video (AMB-1: anonymous access to `ready` videos via the unique URL).

**Response 200:**
- slug: string
- title: string
- status: `"ready"`
- durationSeconds: number
- sizeBytes: integer
- contentType: string
- metadata: object `{ width, height, videoCodec, audioCodec, bitRate, frameRate, formatName }` (fields nullable)
- channel: `{ nickname: string, name: string }`
- createdAt: string (ISO-8601)

**Error responses:**
- 404 VIDEO_NOT_FOUND: no video with this slug, or the video is not `ready` (non-ready videos are only visible to the owner via `GET /videos/{id}/upload`)

---

#### GET /videos/{slug}/stream (SI-03.9)

**Response 302:** `Location` = presigned `GET` URL of the original (inline). The storage answers `Range` requests with `206 Partial Content` (progressive streaming, per `phase-03-videos/TD-08`). `Cache-Control: no-store`.

**Error responses:**
- 404 VIDEO_NOT_FOUND: unknown slug or video not `ready`

---

#### GET /videos/{slug}/download (SI-03.9)

**Response 302:** `Location` = presigned `GET` URL with `ResponseContentDisposition: attachment; filename="{original_file_name}"` (filename sanitized to printable ASCII without quotes/backslashes). `Cache-Control: no-store`.

**Error responses:**
- 404 VIDEO_NOT_FOUND

---

#### GET /videos/{slug}/thumbnail (SI-03.9)

**Response 302:** `Location` = presigned `GET` URL of `thumbnails/{id}.jpg`. `Cache-Control: no-store`.

**Error responses:**
- 404 VIDEO_NOT_FOUND: unknown slug or video not `ready`

---

#### Validation Rules — videos

- `title`: string, trimmed length 1–100
- `fileName`: string, length 1–255
- `fileSize`: integer, 1 ≤ value ≤ 10737418240
- `contentType`: string matching `^video\/[\w.+-]+$`
- `partNumbers`: array of 1–100 integers ≥ 1 (upper bound = video `partCount`, checked in the service)
- `parts[].partNumber`: integer 1–10000; `parts[].etag`: non-empty string
- `id` path params: UUID (`ParseUUIDPipe`); `slug` path params: `^[A-Za-z0-9_-]{11}$` (otherwise 404 VIDEO_NOT_FOUND)

### Authorization Matrix

Global JWT guard with `@Public()` opt-out (inherited phase-02-auth/TD-02). "Owner" = authenticated user whose channel (`channels.user_id = sub`) owns the video (`videos.channel_id`). Ownership is resolved in `VideosService`; a non-owner gets 404 (not 403) so video ids are not disclosed. `VideosController` carries `@SkipThrottle()` — the inherited throttler (phase-02-auth/TD-08) is meant for auth endpoints and its exemption mechanism is `@SkipThrottle()`.

| Endpoint | Anonymous | Authenticated | Owner | Notes |
|----------|-----------|---------------|-------|-------|
| POST /videos | ✗ | ✓ | — | Video is created in the caller's channel |
| GET /videos/{id}/upload | ✗ | ✗ (404) | ✓ | Any status |
| POST /videos/{id}/upload/part-urls | ✗ | ✗ (404) | ✓ | Only while `draft` |
| POST /videos/{id}/upload/complete | ✗ | ✗ (404) | ✓ | `draft` / `processing` |
| GET /videos/{slug} | ✓ | ✓ | ✓ | Only `ready` (AMB-1) — `@Public()` |
| GET /videos/{slug}/stream | ✓ | ✓ | ✓ | Only `ready` — `@Public()` |
| GET /videos/{slug}/download | ✓ | ✓ | ✓ | Only `ready` — `@Public()` |
| GET /videos/{slug}/thumbnail | ✓ | ✓ | ✓ | Only `ready` — `@Public()` |

### Error Catalog

Error response format inherited from phase 02: `{ statusCode, error, message }`. New domain exceptions extend `DomainException` (`src/common/exceptions/domain.exception.ts`) and live in `src/videos/exceptions/video.exceptions.ts`.

| errorCode | HTTP | Message | Trigger |
|-----------|------|---------|---------|
| VIDEO_NOT_FOUND | 404 | Video not found | Unknown id/slug; caller is not the owner (owner endpoints); video not `ready` (public endpoints) |
| VIDEO_NOT_IN_DRAFT | 409 | Video upload is no longer in draft | `part-urls` on non-draft; `complete` on `ready`/`failed` |
| INVALID_PART_NUMBER | 400 | Part number exceeds the upload part count | `part-urls` with a part number > `partCount` |
| UPLOAD_INCOMPLETE | 400 | Upload could not be completed with the given parts | Storage rejects `CompleteMultipartUpload` (`InvalidPart`, `InvalidPartOrder`, `NoSuchUpload`, `EntityTooSmall`) |
| FILE_TOO_LARGE | 400 | Video exceeds the 10 GiB limit | Completed object size > 10737418240 |
| VALIDATION_ERROR | 400 | (array of field errors) | Inherited — DTO / pipe validation failures |

Worker-side failures are not HTTP errors: they are persisted in `videos.failure_reason` with `status = 'failed'` (see Events/Messages).

### Events/Messages

#### video-processing / process-video

**Queue:** `video-processing` (BullMQ on the `redis` Compose service — per `phase-03-videos/TD-01`)
**Job name:** `process-video`

**Payload:**

```json
{ "videoId": "uuid" }
```

**Job options:** `jobId: "video-{videoId}"` (no `:`; dedup while the job exists), `attempts: 3`, `backoff: { type: "exponential", delay: 5000 }`, `removeOnComplete: true`, `removeOnFail: { count: 1000 }` (per `phase-03-videos/TD-05`, `phase-03-videos/TD-06`).

**Producer:** `VideoProcessingProducer.enqueue(videoId)` called by `VideosService.completeUpload` after the `draft → processing` transition (per `phase-03-videos/TD-05`).
**Consumer:** `VideoProcessingConsumer` (`@Processor('video-processing')`) registered only in `VideoWorkerModule`, running in the `video-worker` Compose container (per `phase-03-videos/TD-04`); delegates to `VideoProcessingService.process(videoId, attemptInfo)`.
**Trigger:** client calls `POST /videos/{id}/upload/complete` after uploading all parts.
**Delivery semantics:** at-least-once (per `phase-03-videos/TD-01`). The consumer is idempotent: it skips when the video does not exist or is not `processing`; the thumbnail key is deterministic (overwrite-safe); the `processing → ready|failed` transition is conditional.

**Processing steps (worker):**
1. Load video; skip (complete job without changes) if missing or `status != 'processing'`.
2. Sign an internal presigned `GET` for `storage_key` (`S3_ENDPOINT` client) and run `ffprobe -v error -print_format json -show_format -show_streams <url>` via `spawn` (no shell).
3. No video stream / ffprobe exit ≠ 0 on a reachable object → `UnrecoverableError("Invalid or unsupported video file")`.
4. Extract one frame with `ffmpeg -ss <t> -i <url> -frames:v 1 -vf scale=640:-2 -f image2 -c:v mjpeg pipe:1`, `t = min(1, duration / 2)`; upload to `thumbnails/{id}.jpg`.
5. Conditional update `processing → ready` with `duration_seconds`, `metadata`, `thumbnail_key`.

**Failure policy (per `phase-03-videos/TD-06`):**
- `UnrecoverableError` → `status = 'failed'`, `failure_reason` = message, no retry.
- Any other error on attempt < 3 → rethrown; BullMQ retries with backoff; status stays `processing`.
- Any other error on the 3rd attempt → `status = 'failed'`, `failure_reason` = error message, error rethrown (job ends in failed set).

---

## Dependency Map

```
Pré-requisitos fora da fase (bugfix/* a partir de dev, DG-1 + baseline vermelho):
  bugfix/env-example-mail-from · bugfix/migrations-test-deadlock · bugfix/lint-baseline

SI-03.1 (root — infra, config, Compose)
├── SI-03.2 — StorageService (precisa de config storage + bucket)
├── SI-03.4 — producer BullMQ (precisa de config queue + redis)
└── SI-03.7 — MediaService (precisa de FFmpeg na imagem)
SI-03.3 (root — entidade Video + migration; independente de infra)

SI-03.2 + SI-03.3
└── SI-03.5 — pré-cadastro draft + sessão de upload
    ├── SI-03.9 — leitura pública / stream / download / thumbnail
    └── SI-03.6 — conclusão + enfileiramento (também depende de SI-03.4)
        └── SI-03.8 — worker (também depende de SI-03.7)

SI-03.6 + SI-03.8 + SI-03.9
└── SI-03.10 — pipeline e2e, OpenAPI, CLAUDE.md
```

Ordem linearizada: SI-03.1 → SI-03.2, SI-03.3, SI-03.4, SI-03.7 (paralelizáveis) → SI-03.5 → SI-03.6, SI-03.9 → SI-03.8 → SI-03.10

---

## Deliverables

- [ ] SI-03.1 — Infraestrutura: dependências, configuração e serviços de storage e fila no Compose
- [ ] SI-03.2 — StorageModule: cliente S3 com endpoints interno e público
- [ ] SI-03.3 — Entidade Video, migration CreateVideos e relação com Channel
- [ ] SI-03.4 — Fila de processamento: conexão BullMQ e producer do job `process-video`
- [ ] SI-03.5 — Pré-cadastro do vídeo como rascunho e sessão de upload multipart
- [ ] SI-03.6 — Conclusão do upload e disparo automático do processamento
- [ ] SI-03.7 — MediaService: extração de metadados e thumbnail com ffprobe/FFmpeg
- [ ] SI-03.8 — Video worker: consumo da fila, processamento e política de falha
- [ ] SI-03.9 — Acesso público: metadados, streaming, download e thumbnail pela URL única
- [ ] SI-03.10 — Pipeline ponta a ponta, contrato OpenAPI e documentação de IA

**Phase deliverables (project-plan.md):**

- [ ] Upload de até 10GB funcional — multipart direto ao storage, sem bytes na API
- [ ] Processamento automático do vídeo — duração, metadados e thumbnail pelo worker
- [ ] Streaming funcionando — `Range`/`206` servido pelo storage via URL presigned
- [ ] URLs únicas geradas — `slug` de 11 caracteres com índice único

**Full test suites:**

- [ ] Backend tests pass (`docker compose exec nestjs-api npm test -- --runInBand`)
- [ ] E2E tests pass (`docker compose exec nestjs-api npm run test:e2e`)
- [ ] Type/compilation checks pass (`docker compose exec nestjs-api npx tsc --noEmit`)
- [ ] Lint passes (`docker compose exec nestjs-api npm run lint`)
- [ ] Project builds successfully (`docker compose exec nestjs-api npm run build`)
