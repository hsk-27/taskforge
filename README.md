# TaskForge

A clean, production-structured MERN + TypeScript monorepo focused on **task workflows**, **DAG dependency resolution**, **cycle detection**, and **atomic MongoDB job claiming** — intentionally built without Redis/BullMQ, Redux, or DI containers so every invariant is readable line-by-line.

## Architecture

```text
taskforge/
├── backend/                     # Node.js 24 LTS, Express 5, TypeScript (strict), Mongoose, Zod
│   ├── src/
│   │   ├── config/              # Zod env validation (fail-closed prod), DB lifecycle, OpenAPI 3.0 spec
│   │   ├── routes/              # Express 5 route definitions + auth rate limiting & CSRF checks
│   │   ├── controllers/         # Input parsing (Zod), HttpOnly cookies, HTTP responses
│   │   ├── services/            # Auth, projects/RBAC, graph lock, DAG engine, atomic job queue
│   │   ├── models/              # Mongoose schemas & compound indexes
│   │   ├── middleware/          # JWT auth, CSRF origin guard, rate limiter, request ID, error handler
│   │   ├── validators/          # Zod schemas (including graph edge bounds)
│   │   ├── utils/               # AppError, JWT/SHA-256, cookies, logger w/ redaction, seed guard
│   │   ├── app.ts               # Express app factory (exported for Supertest)
│   │   ├── server.ts            # Process bootstrap & graceful shutdown
│   │   └── seed.ts              # Idempotent dev/test demo data script (blocked in production)
│   └── tests/                   # Vitest + Supertest integration & concurrency regression suites
├── frontend/                    # React 19, TypeScript (strict), Vite, React Router, Tailwind CSS
│   └── src/
│       ├── context/             # AuthContext (in-memory access token + HttpOnly refresh restore)
│       ├── lib/                 # Typed fetch wrapper (credentials: 'include', single-flight refresh)
│       ├── components/          # StatusBadge, TaskModal, LogsDrawer, DagSimulatorView, MembersPanel
│       ├── pages/               # Login, Register, Projects, ProjectDetail
│       └── tests/               # Vitest + Testing Library component tests
├── docker-compose.yml           # MongoDB 7 + backend + frontend (Nginx)
├── .github/workflows/ci.yml     # Typechecks, builds, tests, prod-guard checks & Docker builds
└── .env.example
```

## Key Engineering Guarantees

### 1. Concurrency-Safe DAG Mutations (`backend/src/services/graphLock.service.ts`, `dag.service.ts`)
- Every topology mutation (`createTask`, `updateTask` when changing `dependsOn`, `deleteTask`, `retryFailedTask`), readiness reconciliation, and project deletion acquires a **project-scoped distributed lease lock** stored on the `Project` document in MongoDB (`graphLock: { token, expiresAt }`, `graphVersion`).
- Because locks live in MongoDB (no process-local mutexes and no replica-set transaction requirement), concurrent opposing mutations (`A → B` vs. `B → A`) are serialized across multiple backend instances even on standalone MongoDB 7. Stale locks expire after `10s` and release strictly by owner token.
- Dependency validation runs an **iterative 3-color DFS** (stack-safe) enforcing:
  - `MAX_TASKS_PER_PROJECT = 500`
  - `MAX_DEPS_PER_TASK = 50`
  - `MAX_GRAPH_DEPTH = 200`
- `GET /api/projects/:projectId/dag` runs Kahn's algorithm (priority desc / FIFO tie-breaking) and returns `nodes`, `edges`, `topologicalOrder`, and `layers`.

### 2. Race-Free & Crash-Recoverable Prerequisite Unlocking
- `POST /api/tasks/:taskId/complete` atomically transitions the task to `COMPLETED` and sets a durable `needsUnlock: true` flag in the same `findOneAndUpdate`.
- `reconcileProjectReadiness(projectId)` runs under the project graph lock, evaluates all `PENDING` tasks against authoritative persisted statuses, unlocks eligible tasks conditionally (`status: 'PENDING' → 'READY'`), and clears `needsUnlock` **only** on completed tasks seen in that pass.
- If a process crashes after setting `COMPLETED` and before unlocking, subsequent calls to `POST /api/projects/:projectId/dag/reconcile`, `POST /api/projects/:projectId/jobs/recover`, or `POST /api/projects/:projectId/jobs/claim` detect `needsUnlock: true` and finish unlocking automatically.

### 3. Atomic Job Claiming, Leases & Recovery (`backend/src/services/task.service.ts`)
- `POST /api/projects/:projectId/jobs/claim` uses a single atomic `Task.findOneAndUpdate(...)` matching `{ projectId, status: 'READY' }` OR expired `RUNNING` leases (`leaseExpiresAt < now` and `attempts < maxAttempts`), sorted by `{ priority: -1, createdAt: 1 }`.
- `POST /api/tasks/:taskId/complete` and `POST /api/tasks/:taskId/fail` verify active lease ownership (`status: 'RUNNING'`, `claimedBy`, exact `workerId`, `attempts`, and `leaseExpiresAt >= now`). Failing with remaining attempts re-queues to `READY`; exhausting `maxAttempts` marks `FAILED`.
- Embedded `executionLogs` are capped to the latest 200 entries via `$slice: -200`.
- `POST /api/tasks/:taskId/retry` runs under the graph lock and resets to `READY` only if all prerequisites are `COMPLETED` (otherwise `PENDING`).

### 4. Recoverable Project & Task Deletion (`backend/src/services/project.service.ts`)
- `deleteProject` acquires the project lock, marks `deleting: true` (causing concurrent creates/updates/claims/member edits to return `409 PROJECT_DELETING`), deletes all project tasks, and deletes the project document. Retrying `DELETE /api/projects/:projectId` after an interrupted deletion finishes cleanup cleanly.
- `deleteTask` runs under the project graph lock, rejecting `RUNNING` tasks (`409 TASK_RUNNING`) and tasks with dependents (`409 TASK_HAS_DEPENDENTS`) with no window for concurrent edge insertion.

### 5. Authentication, Cookies, CSRF, Rate Limiting & Observability
- Passwords hashed with `bcryptjs`. Short-lived JWT access tokens are returned in JSON and stored **in memory only** on the frontend (no `localStorage` tokens).
- Refresh tokens are issued in **HttpOnly**, `SameSite=Lax`, `Path=/api/auth` cookies (`Secure` defaults to `true` when `NODE_ENV=production`), stored only as SHA-256 hashes in MongoDB, and rotated atomically on every `/api/auth/refresh` (reused/revoked cookies return `401 REFRESH_TOKEN_REVOKED`).
- Cookie-authenticated routes (`/refresh`, `/logout`) enforce `Sec-Fetch-Site` and `Origin`/`Referer` allowlist checks (`403 CSRF_ORIGIN_REJECTED`).
- Fixed-window rate limiters protect `/api/auth/register`, `/api/auth/login`, and `/api/auth/refresh` (returning `429 RATE_LIMITED` + `Retry-After`). Note: the limiter is in-memory per process; multi-instance deployments should enforce shared limits at the reverse proxy/API gateway.
- Production startup (`NODE_ENV=production`) fails closed if `JWT_ACCESS_SECRET` or `JWT_REFRESH_SECRET` is missing, `< 32` chars, identical, or matches known dev/CI/test/placeholder values. Error messages never print secret values.
- Demo seeding (`npm run seed`) unconditionally throws when `NODE_ENV=production`, and the `/login` demo quick-fill panel is hidden in production builds unless `VITE_ENABLE_DEMO_LOGIN=true`.
- Structured JSON logging (`src/utils/logger.ts`) redacts sensitive keys (`password`, `authorization`, `cookie`, `token`, `secret`, etc.) and propagates `X-Request-Id`.
- Probes: `GET /health/live` (liveness), `GET /health/ready` and `GET /health` (MongoDB readiness).

## Environment Variables

See [.env.example](.env.example). Generate distinct production secrets:

```bash
node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"
```

## Quick Start (Docker Compose)

```bash
cp .env.example .env
# Replace JWT_ACCESS_SECRET and JWT_REFRESH_SECRET with distinct strong random values (>= 32 chars).
# For local HTTP preview over http://localhost:5173, set NODE_ENV=development or COOKIE_SECURE=false.
docker compose up --build
```

If ports `27017`, `4000`, or `5173` are already occupied locally, override `MONGO_PORT`, `BACKEND_PORT`, and `FRONTEND_PORT` in `.env`.

To seed demo data locally (requires `NODE_ENV` other than `production`):

```bash
docker compose exec backend node dist/seed.js
```

Open:
- **Frontend UI:** http://localhost:5173
- **Backend API:** http://localhost:4000
- **Readiness Check:** http://localhost:4000/health/ready
- **Swagger OpenAPI Docs:** http://localhost:4000/api/docs

## Demo Credentials (Development/Test Only)

| Role | Email | Password | Project Permissions |
| --- | --- | --- | --- |
| `ADMIN` | `admin@taskforge.dev` | `Password123!` | Full access + worker simulation |
| `MEMBER` | `member@taskforge.dev` | `Password123!` | Create/edit/retry tasks, view DAG |
| `WORKER` | `worker@taskforge.dev` | `Password123!` | Claim/complete/fail jobs, view DAG |

## Verification Commands

```bash
cd backend
npm run typecheck         # tsc --noEmit (strict + noUncheckedIndexedAccess)
npm run build             # tsc -p tsconfig.build.json
npm test                  # Vitest + Supertest (27 tests: integration + hardening regressions)

cd ../frontend
npm run typecheck         # tsc --noEmit
npm test                  # Vitest + Testing Library component tests
npm run build             # tsc --noEmit && vite build
```
