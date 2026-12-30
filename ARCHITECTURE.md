# TaskForge Architecture

Concise system map for contributors. See [README.md](README.md) for setup, API overview, and environment variables.

## Runtime Topology
- **Frontend (`frontend/`)**: React 19, TypeScript (`strict`, `noUnusedLocals`), Vite 6, React Router 7, Tailwind CSS 4. Nginx 1.27 Alpine proxies `/api/*` and `/health*` to `backend:4000`, with buffering disabled on `/api/projects/:projectId/events` for live SSE.
- **Backend API (`backend/src/server.ts`)**: Node.js 24 LTS, Express 5, TypeScript (`strict`, `noUncheckedIndexedAccess`), Mongoose 8, Zod 3, `bcryptjs`, `jsonwebtoken`, `swagger-ui-express`.
- **Standalone Workers (`backend/src/worker/index.ts`)**: Independent Node.js processes scaled via `docker compose up --scale worker=3` or `npm run worker`.
- **Database**: MongoDB 7 single-node replica set `rs0` in Docker Compose (preserves `mongo_data`; enables Change Streams). Tests support both `TEST_MONGODB_URI` and standalone `mongodb-memory-server` (polling fallback).

## Backend Layers
- `src/routes` → `src/controllers` → `src/services` → `src/models` → `src/middleware`.
- `src/handlers/`: Zod-validated deterministic handlers (`project_snapshot`, `calculate_metrics`, `aggregate_report`, `build_report`, `deterministic_step`) registered in `handlerRegistry.ts`.
- `src/worker/`: `WorkerRuntime`, `workerRegistry`, `shutdown`, and `index.ts`.
- `src/services/`:
  - `taskClaim.service.ts`: single authoritative atomic claim (`executableOnly`, `nextRunAt`, `deleting !== true` post-claim rollback, UUID `leaseToken`, `executionId`, monotonic `fencingGeneration`).
  - `taskLease.service.ts`: retry backoff with jitter, execution history helper, conditional lease renewal (never revives expired leases), fenced progress/log/shutdown release.
  - `taskExecution.service.ts`: fenced completion (`needsUnlock: true` + `reconcileProjectReadiness`) and failure (backoff retry or terminal `FAILED` + `needsPropagation: true` + `propagateTerminalFailures`).
  - `taskFailurePropagation.service.ts`: iterative `BLOCKED` propagation and `replayFromFailedNode` subgraph reset preserving unaffected upstream/sibling branches and `executionHistory`.
  - `taskRecovery.service.ts`: bounded-batch recovery sweep (expired leases, `needsUnlock`, `needsPropagation`, stale workers → `OFFLINE`).
  - `eventStream.service.ts`: shared per-process MongoDB Change Stream dispatcher with graceful polling fallback and `MAX_SSE_CONNECTIONS` cap.
  - `workerQuery.service.ts`: read models for `/workers` (derived `STALE` status + queue health) and `/reports`.
  - `graphLock.service.ts`, `dag.service.ts`, `project.service.ts`, `task.service.ts`, `auth.service.ts`.
- Error contract: `{ error: { code, message, details? } }`.

## Collections & Key Indexes
- `users`: unique `email`, hidden `passwordHash`, hidden SHA-256 `refreshTokenHashes[]` (max 10).
- `projects`: `ownerId`, `members[{ userId, role }]`, `graphVersion`, hidden `graphLock{ token, expiresAt }`, `deleting`.
- `tasks`: `projectId`, `status` (`PENDING|READY|RUNNING|COMPLETED|FAILED|BLOCKED`), `priority`, `dependsOn[]`, `handlerType`, `inputPayload`, `outputResult`, `executionId`, hidden `leaseToken` (`select: false`), `fencingGeneration`, `nextRunAt`, `progress`, `blockedByTaskId`, `needsUnlock`, `needsPropagation`, capped `executionLogs[]` (`-200`) & `executionHistory[]` (`-20`).
  - `{ status: 1, handlerType: 1, nextRunAt: 1, priority: -1, createdAt: 1 }` (worker executable queue claim)
  - `{ projectId: 1, status: 1, priority: -1, createdAt: 1 }` (project priority/FIFO claim)
  - `{ status: 1, leaseExpiresAt: 1 }` & `{ projectId: 1, status: 1, leaseExpiresAt: 1 }` (lease recovery/reclaim)
  - `{ projectId: 1, dependsOn: 1 }`, `{ projectId: 1, status: 1, needsUnlock: 1 }`, `{ status: 1, needsPropagation: 1 }`.
- `workerregistrations`: unique `workerId`, `status` (`ONLINE|SHUTTING_DOWN|OFFLINE`), TTL `expiresAt`.
- `reports`: unique `{ taskId: 1, executionId: 1 }` idempotency key; deleted with parent project.

## Core Correctness & Security Invariants
- **No arbitrary code execution**: Only registered Zod-validated handlers run in workers; planning-only tasks (`handlerType: null`) are skipped by workers.
- **No lease token leakage**: `leaseToken` uses `select: false` and is never serialized in API responses (`contracts.test.ts` enforces `.strict()`).
- **Fencing & cancellation**: Expired leases are never revived; heartbeats run every `leaseDurationMs / 3` and abort handlers via `AbortController` on loss or shutdown.
- **DAG & unlock/block safety**: `withProjectGraphLock` serializes topology mutations, `reconcileProjectReadiness`, `propagateTerminalFailures`, `replayFromFailedNode`, and `deleteProject`.
- **Auth & SSE**: Access JWT stays in memory; refresh JWT lives in HttpOnly cookie (`Path=/api/auth`, SHA-256 hashed, single-use rotation, CSRF origin checks). SSE uses `fetch()` streaming with `Authorization: Bearer` headers (query tokens rejected with `401`).

## Known Limitations
- **Single-node `rs0` is not HA**: Exists to support Change Streams locally in Docker Compose.
- **At-least-once attempts**: Fenced state updates + idempotent handlers, not exactly-once external side effects.
- **Per-process rate limiting**: In-memory limiter (IPv6 `/64`-grouped, capped at 10,000 entries); add edge limiting for multi-replica API scaling.
- **Pinned majors**: `mongoose@8` and `zod@3` remain pinned to avoid SemVer major migrations.
- **Playwright E2E**: Configured in `frontend/playwright.config.ts` using the local system Chrome channel (`E2E_BASE_URL`), covering the report pipeline and failure/blocking/replay journeys alongside `backend/tests/execution.test.ts` (multi-process OS workers).
