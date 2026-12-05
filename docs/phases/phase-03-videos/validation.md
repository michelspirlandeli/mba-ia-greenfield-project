---
kind: phase
name: phase-03-videos
status: clean
issue_count: 0
sources_mtime:
  docs/phases/phase-03-videos/context.md: "2026-12-05T14:00:18-03:00"
  docs/decisions/technical-decisions-phase-03-videos.md: "2026-12-05T14:00:18-03:00"
issues:
  - id: IC-1
    status: resolved
    summary: "Testing guide mandates local-filesystem storage; architecture mandates S3/MinIO"
    resolved_by: clarification
  - id: AMB-1
    status: resolved
    summary: "Who may stream/download a ready video before Fase 04 visibility exists"
    resolved_by: clarification
  - id: AMB-2
    status: resolved
    summary: "'Rascunho' (Fase 03 status) vs 'rascunho → publicação' (Fase 04) boundary"
    resolved_by: clarification
  - id: AMB-3
    status: resolved
    summary: "Which metadata the client provides at pre-registration (title source)"
    resolved_by: clarification
  - id: MD-1
    status: resolved
    summary: "No TD for presigned URL public endpoint, bucket CORS and env-key contract"
    resolved_by: phase-03-videos/TD-10
  - id: MD-2
    status: resolved
    summary: "No TD for abandoned multipart uploads / stale draft cleanup"
    resolved_by: phase-03-videos/TD-11
  - id: DG-1
    status: resolved
    summary: "Inherited .env.example breaks docker compose (unquoted MAIL_FROM)"
    resolved_by: clarification
  - id: OQ-1
    status: resolved
    summary: "TD-01 pending — Background Queue Technology"
    resolved_by: phase-03-videos/TD-01
  - id: OQ-2
    status: resolved
    summary: "TD-02 pending — Large File Upload Protocol"
    resolved_by: phase-03-videos/TD-02
  - id: OQ-3
    status: resolved
    summary: "TD-03 pending — Object Storage Client and Bucket/Key Layout"
    resolved_by: phase-03-videos/TD-03
  - id: OQ-4
    status: resolved
    summary: "TD-04 pending — Video Worker Runtime and FFmpeg Integration"
    resolved_by: phase-03-videos/TD-04
  - id: OQ-5
    status: resolved
    summary: "TD-05 pending — Upload Completion Detection and Processing Trigger"
    resolved_by: phase-03-videos/TD-05
  - id: OQ-6
    status: resolved
    summary: "TD-06 pending — Video Status Lifecycle and Failure Policy"
    resolved_by: phase-03-videos/TD-06
  - id: OQ-7
    status: resolved
    summary: "TD-07 pending — Unique Video URL Identifier"
    resolved_by: phase-03-videos/TD-07
  - id: OQ-8
    status: resolved
    summary: "TD-08 pending — Streaming and Download Delivery"
    resolved_by: phase-03-videos/TD-08
  - id: OQ-9
    status: resolved
    summary: "TD-09 pending — Upload Policy limits"
    resolved_by: phase-03-videos/TD-09
  - id: OQ-10
    status: resolved
    summary: "TD-10 pending — Storage Endpoint Topology, CORS and Env-Key Contract"
    resolved_by: phase-03-videos/TD-10
  - id: OQ-11
    status: resolved
    summary: "TD-11 pending — Abandoned Multipart Uploads and Stale Drafts"
    resolved_by: phase-03-videos/TD-11
advisories: []
---

# phase-03-videos — Validation

## Findings

### Inconsistencies

_None._

### Ambiguities

_None._

### Missing Decisions

_None._

### Dependency Gaps

_None._

### Inherited Constraint Conflicts

_None._

### Unresolved Open Questions

_None._

### UI Coverage Gaps

_None._ (No UI scope in this phase.)

## Resolved Issues

- **MD-1** _(resolved_by phase-03-videos/TD-10)_ — No TD for presigned URL public endpoint, bucket CORS and env-key contract. Resolved by `/research` cycle adding TD-10.
- **MD-2** _(resolved_by phase-03-videos/TD-11)_ — No TD for abandoned multipart uploads / stale draft cleanup. Resolved by `/research` cycle adding TD-11.
- **IC-1** _(resolved_by clarification)_ — Testing guide vs S3/MinIO architecture. Integration/e2e tests use the real MinIO service from Compose (same strategy as PostgreSQL/Mailpit); `references/external-systems.md` of the testing guide is updated by the infra SI to reflect it.
- **AMB-1** _(resolved_by clarification)_ — Stream/download access in Fase 03. Any client (anonymous included) can read metadata, stream and download a `ready` video by its unique URL; non-`ready` videos are visible only to the owning channel's user (404 for others). Fase 04 layers visibility on top.
- **AMB-2** _(resolved_by clarification)_ — "Rascunho" boundary with Fase 04. The `status` column models only the processing lifecycle (`draft → processing → ready | failed`); Fase 04 adds a separate publication field without changing these values.
- **AMB-3** _(resolved_by clarification)_ — Pre-registration payload. Client sends `title` (required, 1–100 chars) + `fileName`, `fileSize`, `contentType`.
- **DG-1** _(resolved_by clarification)_ — Broken `.env.example` (unquoted `MAIL_FROM`). Fixed as a separate `bugfix/env-example-mail-from` branch from `dev` before implementation (CLAUDE.md scope rule: do not mix scopes).
- **OQ-1** _(resolved_by phase-03-videos/TD-01)_ — TD-01 decided via `/plan-resolve` — Background Queue Technology.
- **OQ-2** _(resolved_by phase-03-videos/TD-02)_ — TD-02 decided via `/plan-resolve` — Large File Upload Protocol.
- **OQ-3** _(resolved_by phase-03-videos/TD-03)_ — TD-03 decided via `/plan-resolve` — Object Storage Client and Bucket/Key Layout.
- **OQ-4** _(resolved_by phase-03-videos/TD-04)_ — TD-04 decided via `/plan-resolve` — Video Worker Runtime and FFmpeg Integration.
- **OQ-5** _(resolved_by phase-03-videos/TD-05)_ — TD-05 decided via `/plan-resolve` — Upload Completion Detection and Processing Trigger.
- **OQ-6** _(resolved_by phase-03-videos/TD-06)_ — TD-06 decided via `/plan-resolve` — Video Status Lifecycle and Failure Policy.
- **OQ-7** _(resolved_by phase-03-videos/TD-07)_ — TD-07 decided via `/plan-resolve` — Unique Video URL Identifier.
- **OQ-8** _(resolved_by phase-03-videos/TD-08)_ — TD-08 decided via `/plan-resolve` — Streaming and Download Delivery.
- **OQ-9** _(resolved_by phase-03-videos/TD-09)_ — TD-09 decided via `/plan-resolve` — Upload Policy limits.
- **OQ-10** _(resolved_by phase-03-videos/TD-10)_ — TD-10 decided via `/plan-resolve` — Storage Endpoint Topology, CORS and Env-Key Contract.
- **OQ-11** _(resolved_by phase-03-videos/TD-11)_ — TD-11 decided via `/plan-resolve` — Abandoned Multipart Uploads and Stale Drafts.
