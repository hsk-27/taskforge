<p align="left">
  <img src="frontend/public/taskforge-favicon.svg" alt="TaskForge logo" width="48" height="48" />
</p>

# TaskForge

[![CI](https://github.com/hsk-27/taskforge/actions/workflows/ci.yml/badge.svg)](https://github.com/hsk-27/taskforge/actions/workflows/ci.yml)

A MongoDB-coordinated, multi-process **DAG Workflow Orchestration and Job Execution Platform** built on Node.js 24 LTS, Express 5, React 19, TypeScript, and MongoDB 7 (single-node replica set `rs0` in Docker Compose).

Standalone TypeScript worker processes (`docker compose up --scale worker=3`) register in MongoDB, atomically claim eligible DAG tasks with renewable fenced leases, execute strict Zod-validated handlers, pass upstream outputs downstream, persist idempotent reports, propagate failures as `BLOCKED`, replay failed subgraphs without rerunning unaffected branches, and stream live updates to the UI over authenticated SSE backed by MongoDB Change Streams (with automatic polling fallback).

No Redis, BullMQ, Kafka, RabbitMQ, Socket.io, or arbitrary code execution is used.

---

## Key Capabilities

- **Standalone Multi-Process Workers:** Run any number of independent worker processes (`npm run worker` or `docker compose up -d --scale worker=3`) with configurable concurrency (`WORKER_CONCURRENCY`), unique worker IDs, MongoDB heartbeat presence (`WorkerRegistration` with TTL), and cooperative `SIGTERM`/`SIGINT` shutdown.
- **Typed Handler Registry & Real Data Passing:** Deterministic, database-contained handlers validated with Zod on both input and output:
  - `project_snapshot` — captures authoritative project metadata and task records from MongoDB.
  - `calculate_metrics` — consumes `project_snapshot` and computes completion, status, attempt, and priority metrics.
  - `aggregate_report` — merges snapshot + metrics into structured summary, highlights, and recommendations.
  - `build_report` — idempotently persists a `Report` document keyed uniquely on `(taskId, executionId)`.
  - `deterministic_step` — bounded abortable step (`delayMs`, `failOnAttempts`) for testing concurrency, retries, blocking, and replay.
  - Planning-only tasks (`handlerType: null`) are intentionally skipped by background workers.
- **DAG Engine & Concurrency-Safe Mutations:** Iterative 3-color DFS cycle detection (`400 CYCLIC_DEPENDENCY`), Kahn's topological sort and execution layers, and MongoDB `graphLock` serialization across processes.
- **Atomic Claiming, Renewable Leases & Fencing:** Single `Task.findOneAndUpdate(...)` claims highest-priority `READY` executable tasks (respecting `nextRunAt` backoff and `deleting !== true`) or expired `RUNNING` leases. Every claim issues a secret `leaseToken` (hidden from API responses) and monotonic `fencingGeneration`. Heartbeats renew leases every `leaseDurationMs / 3` and **never revive expired leases**; lost ownership triggers `AbortController` cancellation and rejects stale writes with `409 LEASE_FENCED`.
- **Retries, Failure Blocking & Subgraph Replay:** Bounded exponential backoff with jitter (`nextRunAt`), terminal `FAILED` with durable `needsPropagation: true`, iterative downstream `BLOCKED` propagation (leaving independent branches intact), and `POST /api/tasks/:taskId/replay` resetting only the failed node and downstream subgraph while preserving `executionHistory` and monotonic `fencingGeneration`.
- **Bounded Crash Recovery:** `runRecoverySweep` reaps expired leases (re-queueing with backoff or failing + blocking if attempts exhausted), resumes `needsUnlock`/`needsPropagation` markers, and marks stale workers `OFFLINE`.
- **Authenticated Live SSE:** `GET /api/projects/:projectId/events` streams updates via `fetch()` with `Authorization: Bearer` headers (no tokens in query strings), backed by shared per-process MongoDB Change Streams with automatic polling fallback when running without a replica set.
- **Hardened Auth & RBAC:** `bcryptjs`, in-memory JWT access tokens, rotating HttpOnly refresh cookies (SHA-256 hashed with replay detection), CSRF origin validation, bounded fixed-window auth rate limiting, fail-closed production JWT checks, and project-scoped `ADMIN` / `MEMBER` / `WORKER` roles.

---

## Architecture

```mermaid
flowchart LR
  UI["React 19 Frontend<br/>(Task Board · DAG · Ops · Reports)"] -->|"REST + Fetch SSE<br/>(Authorization Bearer)"| API["Express 5 API<br/>(Auth · RBAC · SSE Dispatcher)"]
  W1["Worker Process 1<br/>(WORKER_CONCURRENCY=2)"] -->|"Atomic Claim + Heartbeat<br/>+ Fenced Writes"| DB
  W2["Worker Process 2<br/>(WORKER_CONCURRENCY=2)"] -->|"Atomic Claim + Heartbeat<br/>+ Fenced Writes"| DB
  W3["Worker Process 3<br/>(WORKER_CONCURRENCY=2)"] -->|"Atomic Claim + Heartbeat<br/>+ Fenced Writes"| DB
  API -->|"Change Streams<br/>(or Polling Fallback)"| DB[("MongoDB 7 Replica Set rs0<br/>Users · Projects · Tasks<br/>Workers · Reports")]
```

### Delivery Semantics (Honest Guarantee)
TaskForge provides **at-least-once execution attempts with fenced MongoDB state transitions and idempotent handlers** (e.g., `build_report` upserts uniquely on `{ taskId, executionId }`). It does **not** claim mathematically guaranteed exactly-once execution for arbitrary external side effects.

---

## Tech Stack

| Layer | Technologies |
| --- | --- |
| **Backend & Worker** | Node.js 24 LTS, Express 5, TypeScript (`strict`, `noUncheckedIndexedAccess`), Mongoose 8, Zod 3, `bcryptjs`, `jsonwebtoken`, `helmet`, `cors`, `swagger-ui-express` |
| **Frontend** | React 19, TypeScript (`strict`, `noUnusedLocals`), Vite 6, React Router 7, Tailwind CSS 4, `lucide-react` |
| **Database** | MongoDB 7 (`rs0` single-node replica set in Docker Compose for Change Streams) |
| **Testing** | Vitest, Supertest, `mongodb-memory-server`, real spawned OS worker processes, Testing Library (`jsdom`) |
| **Infra / CI** | Docker Compose (`--scale worker=3`), Nginx 1.27 Alpine (SSE proxy buffering disabled), GitHub Actions |

---

## API Overview

Interactive OpenAPI 3.0 docs are served at `/api/docs` (raw spec at `/api/docs.json`).

| Method & Path | Access | Description |
| --- | --- | --- |
| `GET /health/live` | Public | Process liveness probe |
| `GET /health/ready`, `GET /health` | Public | MongoDB readiness probe (`200` / `503`) |
| `GET /api/handlers` | Auth | List registered execution handlers and default payloads |
| `POST /api/auth/register` / `login` | Public (rate-limited) | Issue in-memory access token and HttpOnly refresh cookie |
| `POST /api/auth/refresh` / `logout` | Cookie + CSRF check | Rotate or revoke refresh cookie |
| `GET /api/auth/me` | Auth | Current user profile |
| `GET/POST /api/projects` | Auth | List or create project (creator becomes `ADMIN` owner) |
| `GET/PATCH/DELETE /api/projects/:projectId` | Member / `ADMIN` | Project detail, update, or recoverable delete (tasks + reports) |
| `POST/DELETE /api/projects/:projectId/members[/:userId]` | `ADMIN` | Manage project membership and roles |
| `GET/POST /api/projects/:projectId/tasks` | Member / `ADMIN`, `MEMBER` | List or create tasks with cycle checks and validated handler inputs |
| `GET /api/projects/:projectId/dag` | Member | Nodes, edges, `topologicalOrder`, and execution `layers` |
| `POST /api/projects/:projectId/dag/reconcile` | Member | Reconcile `PENDING → READY` and `FAILED → BLOCKED` |
| `GET /api/projects/:projectId/workers` | Member | Worker registry (`ONLINE`/`STALE`/`SHUTTING_DOWN`/`OFFLINE`) and queue health |
| `GET /api/projects/:projectId/reports` | Member | Persisted `Report` documents generated by `build_report` |
| `GET /api/projects/:projectId/events` | Member | Authenticated SSE stream (Bearer header only; rejects query tokens) |
| `POST /api/projects/:projectId/jobs/claim` | `ADMIN`, `WORKER` | Manual atomic claim (`200` / `204`) |
| `POST /api/projects/:projectId/jobs/recover` | `ADMIN`, `WORKER` | Bounded recovery sweep (expired leases, unlocks, blocking, stale workers) |
| `GET/PATCH/DELETE /api/tasks/:taskId` | Member / `ADMIN`, `MEMBER` / `ADMIN` | Inspect, edit (handler config locked while `RUNNING`/`COMPLETED`), or delete |
| `POST /api/tasks/:taskId/complete` / `fail` | `ADMIN`, `WORKER` | Fenced completion (unlocks downstream) or failure (retry/block) |
| `POST /api/tasks/:taskId/retry` | `ADMIN`, `MEMBER` | Reset single `FAILED` task to `READY` or `PENDING` |
| `POST /api/tasks/:taskId/replay` | `ADMIN`, `MEMBER` | Reset `FAILED`/`BLOCKED` node + downstream subgraph, preserving upstream |

---

## Quick Start

### Docker Compose (Single-Node Replica Set + 3 Scaled Workers)

1. Copy `.env.example` to `.env` and populate strong distinct JWT secrets:

   ```bash
   cp .env.example .env
   node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"
   ```

   For local plain-HTTP access (`http://localhost:5173`), set `COOKIE_SECURE=false` in `.env`.

2. Start MongoDB (`rs0`), backend API, frontend (Nginx), and 3 real worker containers:

   ```bash
   docker compose up -d --build --scale worker=3
   ```

   Note: `mongo` initializes single-node replica set `rs0` idempotently while preserving any existing `mongo_data` volume. Never run `docker compose down -v` if you want to keep stored data. When connecting directly from host tools to `127.0.0.1:27017`, append `?directConnection=true`.

3. Seed executable demo workflows (requires `NODE_ENV` other than `production`):

   ```bash
   docker compose exec -e NODE_ENV=development backend node dist/seed.js
   ```

   Watch the 3 workers claim and execute the pipelines:

   ```bash
   docker compose logs -f worker
   ```

4. Open the app:
   - Frontend: `http://localhost:5173` (or your configured `FRONTEND_PORT`)
   - API docs: `http://localhost:5173/api/docs`
   - Readiness: `http://localhost:5173/health/ready`

### Local Development (Without Docker for App Processes)

```bash
# Backend API
cd backend
cp ../.env.example .env
npm ci
npm run seed          # Seeds 3 demo users & 2 executable DAG projects (9 tasks)
npm run dev

# Worker process (separate terminal — run 2+ terminals to observe competing workers)
cd backend
npm run worker

# Frontend (separate terminal)
cd frontend
npm ci
npm run dev
```

### Demo Credentials (Development / Test Only)

| Role | Email | Password |
| --- | --- | --- |
| `ADMIN` | `admin@taskforge.dev` | `Password123!` |
| `MEMBER` | `member@taskforge.dev` | `Password123!` |
| `WORKER` | `worker@taskforge.dev` | `Password123!` |

Demo seeding is unconditionally refused when `NODE_ENV=production`. Demo quick-fill buttons on `/login` are hidden in production builds unless `VITE_ENABLE_DEMO_LOGIN=true`.

---

## Verification & Testing

Run the deterministic verification gate from the repository root:

```bash
node scripts/verify.mjs
```

It runs backend strict typecheck (`--noUnusedLocals --noUnusedParameters`), build, all 4 Vitest suites (`hardening.test.ts`, `taskforge.test.ts`, `contracts.test.ts`, and `execution.test.ts` including real spawned OS worker processes), production JWT-secret and seed fail-closed checks, frontend strict typecheck, Vitest + Testing Library component tests, Vite production build, zero-`any`/`window.confirm` scan, and production bundle credential scan.

### Execution Lifecycle

1. **Task creation & validation:** Users create tasks via `POST /api/projects/:projectId/tasks` with optional `dependsOn`, `priority`, `maxAttempts`, `handlerType`, and Zod-validated `inputPayload`.
2. **Graph safety:** All topology edits run under the MongoDB `graphLock` lease with iterative 3-color DFS cycle detection and depth/count limits.
3. **Readiness transition:** Root tasks or tasks whose prerequisites are all `COMPLETED` become `READY`; tasks depending on `FAILED`/`BLOCKED` prerequisites start `BLOCKED`.
4. **Atomic claiming:** Independent workers claim eligible `READY` executable tasks (or expired `RUNNING` leases with attempts left) via a single `Task.findOneAndUpdate`, respecting `deleting !== true` and `nextRunAt <= now`, issuing a hidden `leaseToken` and incrementing `fencingGeneration`.
5. **Execution & heartbeats:** Workers load validated outputs from `COMPLETED` same-project upstream dependencies, execute the registered handler, and renew leases every `leaseDurationMs / 3`. Lost ownership triggers `AbortController` cancellation and rejects stale writes with `409 LEASE_FENCED`.
6. **Completion / retry / blocking:** Successful tasks persist `outputResult`, set `needsUnlock: true`, and reconcile downstream `PENDING → READY`. Failed tasks either schedule exponential backoff (`nextRunAt`) or become terminal `FAILED` with `needsPropagation: true`, iteratively marking descendants `BLOCKED`.
7. **Replay & recovery:** `POST /api/tasks/:taskId/replay` resets a `FAILED`/`BLOCKED` node and its downstream subgraph while preserving unaffected upstream/sibling branches, `executionHistory`, and monotonic `fencingGeneration`. `runRecoverySweep` idempotently reaps expired leases, resumes `needsUnlock`/`needsPropagation`, and marks stale workers `OFFLINE`.

### Report Pipeline Example (Persisted MongoDB Output)

Chaining `project_snapshot` → `calculate_metrics` → `aggregate_report` → `build_report` persists a validated `Report` document uniquely keyed on `(taskId, executionId)` (example output observed against the live Docker stack):

```json
{
  "title": "Executive Workflow Health Report",
  "summary": "0 of 4 tasks completed (0%). 0 failed, 0 blocked, 1 running, 0 ready, 3 pending across 1 total attempt(s).",
  "metrics": {
    "totalTasks": 4,
    "completedTasks": 0,
    "runningTasks": 1,
    "pendingTasks": 3,
    "completionPercent": 0,
    "totalAttempts": 1,
    "averageAttempts": 0.25
  },
  "highlights": [
    "Completion rate: 0% (0/4)",
    "Execution volume: 1 attempt(s) (avg 0.25 per task)"
  ],
  "generatedByWorkerId": "worker-370e7fbb1e2a-1-717061"
}
```

*(Note: `project_snapshot` captures workspace state at Stage 0 while it is running—before downstream report tasks finish.)*

### Troubleshooting

- **Port conflict (`27017` / `4000` / `5173`):** Set `MONGO_PORT`, `BACKEND_PORT`, or `FRONTEND_PORT` in `.env` before running `docker compose up -d --build --scale worker=3`.
- **Direct host connection to MongoDB:** Because `mongo` runs as single-node replica set `rs0` advertising `mongo:27017`, host tools connecting to `127.0.0.1:27017` should append `?directConnection=true`.
- **Refresh cookie fails over local HTTP:** Set `COOKIE_SECURE=false` in `.env` when accessing `http://localhost:<port>` without TLS.
- **Seed script refused:** `dist/seed.js` intentionally fails when `NODE_ENV=production`. For local Docker demos, invoke `docker compose exec -e NODE_ENV=development backend node dist/seed.js`.
- **SSE displays `Polling Fallback`:** Expected when connecting to a standalone MongoDB instance without a replica set (`rs0`); Docker Compose enables `rs0` automatically.
- **Workers stay idle on `READY` tasks:** Verify the task defines a registered `handlerType` (planning-only tasks are skipped intentionally) and that `nextRunAt` retry backoff has elapsed.

See [ARCHITECTURE.md](ARCHITECTURE.md) for the concise architecture map, invariants, and honest limitations.

---

## Known Limitations

- **Single-node replica set (`rs0`):** Enables MongoDB Change Streams locally without high availability. Do not describe it as an HA MongoDB deployment.
- **Per-process rate limiting:** In-memory fixed-window limiters do not share state across multiple API replicas; enforce gateway-level limiting when horizontally scaling the API.
- **At-least-once semantics:** Handlers must stay deterministic and idempotent; external non-idempotent side effects are intentionally out of scope.
- **Dependency majors:** `mongoose@8` and `zod@3` stay pinned to avoid unrequested SemVer major migrations.
- **Playwright E2E:** Run `npm --prefix frontend run test:e2e` against a live local stack (`http://localhost:5180` or `E2E_BASE_URL`) using the installed Chrome browser channel (no bundled browser download required).
