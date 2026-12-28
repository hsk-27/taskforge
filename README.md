<p align="left">
  <img src="frontend/public/taskforge-favicon.svg" alt="TaskForge logo" width="48" height="48" />
</p>

# TaskForge

[![CI](https://github.com/hsk-27/taskforge/actions/workflows/ci.yml/badge.svg)](https://github.com/hsk-27/taskforge/actions/workflows/ci.yml)

A full-stack MERN + TypeScript task workflow engine featuring **project-scoped RBAC**, **DAG dependency resolution with cycle detection**, and **atomic MongoDB job claiming with worker leases**.

Designed with a flat, layered architecture (`routes → controllers → services → models → middleware`) and MongoDB atomic document operations — without Redis, BullMQ, Redux, or DI containers.

---

## Key Capabilities

- **DAG Dependency Engine:** Iterative 3-color DFS cycle detection (rejecting self-loops and cycles with `400 CYCLIC_DEPENDENCY` and the offending path), Kahn's topological ordering with execution layers, and server-side graph bounds.
- **Concurrency-Safe Graph Mutations:** Project-scoped distributed lease locks stored on the `Project` document serialize topology mutations, readiness reconciliation, and deletion across backend instances without requiring a replica set.
- **Crash-Recoverable Prerequisite Unlocking:** Task completion atomically sets a durable `needsUnlock` marker; readiness reconciliation evaluates authoritative persisted state so concurrent completions or mid-flight crashes never permanently strand downstream `PENDING` tasks.
- **Atomic Job Claiming & Leases:** Single `Task.findOneAndUpdate(...)` claims highest-priority `READY` tasks (FIFO tie-breaking) or expired `RUNNING` leases with remaining attempts, enforcing exact lease ownership (`claimedBy`, `workerId`, `attempts`, `leaseExpiresAt`).
- **Hardened Authentication:** `bcryptjs` password hashing, short-lived in-memory JWT access tokens, rotating **HttpOnly** refresh cookies stored as SHA-256 hashes with replay detection, CSRF origin validation, auth rate limiting, and fail-closed production secret checks.
- **Project-Scoped RBAC:** Enforces `ADMIN`, `MEMBER`, and `WORKER` membership roles across all project, task, DAG, and job routes.
- **Observability & API Docs:** Structured JSON logging with sensitive-key redaction, `X-Request-Id` propagation, `/health/live` and `/health/ready` probes, and OpenAPI 3.0 Swagger UI at `/api/docs`.
- **Interactive Frontend Simulator:** React 19 UI with task board (status filters, search, priority/FIFO sort), embedded execution logs drawer, DAG layer visualization, inline member role management, project settings, and a live worker simulator including 3× concurrent claim races and impostor-lease checks.

---

## Architecture

```mermaid
flowchart LR
  UI["React 19 Frontend<br/>(Vite + Nginx)"] -->|"/api/* & /health/*"| API["Express 5 API<br/>(Node.js 24 LTS + Zod)"]
  API --> Auth["Auth & RBAC<br/>(HttpOnly Cookies + Rate Limit)"]
  API --> Graph["DAG Engine & Graph Lock<br/>(Iterative DFS + Kahn's Order)"]
  API --> Queue["Atomic Job Queue<br/>(findOneAndUpdate + Leases)"]
  Auth --> DB[("MongoDB 7<br/>Users / Projects / Tasks")]
  Graph --> DB
  Queue --> DB
```

```text
taskforge/
├── backend/                     # Node.js 24 LTS, Express 5, TypeScript (strict), Mongoose, Zod
│   ├── src/
│   │   ├── config/              # Zod env validation (fail-closed prod), DB lifecycle, OpenAPI spec
│   │   ├── routes/              # Auth, project, task, DAG, and job routes
│   │   ├── controllers/         # Request parsing, HttpOnly cookies, HTTP responses
│   │   ├── services/            # auth, project, graphLock, dag, task
│   │   ├── models/              # User, Project, Task schemas & compound indexes
│   │   ├── middleware/          # JWT auth, CSRF origin guard, rate limiter, request ID, error handler
│   │   ├── validators/          # Zod schemas with edge/input bounds
│   │   ├── utils/               # AppError, JWT/SHA-256, cookies, logger w/ redaction, seed guard
│   │   ├── app.ts               # Express app factory (exported for Supertest)
│   │   ├── server.ts            # Process bootstrap & graceful shutdown
│   │   └── seed.ts              # Idempotent dev/test seed script (blocked in production)
│   ├── tests/                   # Vitest + Supertest integration & hardening regression suites
│   ├── Dockerfile               # Multi-stage build, non-root `node` runtime
│   └── .dockerignore
├── frontend/                    # React 19, TypeScript (strict), Vite, React Router, Tailwind CSS v4
│   ├── public/                  # Corporate vector logo & favicon SVGs
│   ├── src/
│   │   ├── context/             # AuthContext (in-memory access token + cookie restore)
│   │   ├── lib/                 # Typed fetch wrapper (credentials: 'include', single-flight refresh)
│   │   ├── components/          # Layout, TaskBoard, ProjectSettingsModal, TaskModal, LogsDrawer, DagSimulatorView, MembersPanel
│   │   │   ├── dag/             # dagGeometry, DagNodeCard, WorkerSimulatorPanel
│   │   │   └── ui/              # BrandMark, ConfirmDialog, ErrorBoundary, StatusSegmentBar, ToastProvider, hooks
│   │   ├── pages/               # LoginPage, RegisterPage, ProjectsPage, ProjectDetailPage
│   │   └── tests/               # Vitest + Testing Library component tests
│   ├── nginx.conf               # SPA fallback, gzip, security headers, /api & /health proxy
│   ├── Dockerfile               # Multi-stage build, Nginx 1.27 Alpine runtime
│   └── .dockerignore
├── .github/workflows/ci.yml     # Typechecks, builds, tests, prod guards & Docker builds
├── docker-compose.yml           # MongoDB 7 + backend + frontend
├── .env.example
├── .gitattributes
└── .gitignore
```

---

## Tech Stack

| Layer | Technologies |
| --- | --- |
| **Backend** | Node.js 24 LTS, Express 5, TypeScript (`strict`, `noUncheckedIndexedAccess`), Mongoose 8, Zod 3, `bcryptjs`, `jsonwebtoken`, `helmet`, `cors`, `swagger-ui-express` |
| **Frontend** | React 19, TypeScript (`strict`, `noUncheckedIndexedAccess`), Vite 6, React Router 7, Tailwind CSS 4, `lucide-react` |
| **Database** | MongoDB 7 (compound indexes for queue claiming, stale-lease scans, reverse DAG lookups, and unlock recovery) |
| **Testing** | Vitest, Supertest, `mongodb-memory-server`, Testing Library (`@testing-library/react`, `@testing-library/user-event`, `jsdom`) |
| **Infra / CI** | Docker Compose, Nginx 1.27 Alpine, GitHub Actions (`mongo:7` service container + image builds) |

---

## Engineering Guarantees

### Concurrency-Safe DAG Mutations
All topology-changing operations (`createTask`, dependency-modifying `updateTask`, `deleteTask`, `retryFailedTask`), readiness reconciliation, and project deletion acquire a MongoDB lease lock (`graphLock: { token, expiresAt }`) on the `Project` document and bump `graphVersion`.
- Serializes opposing concurrent mutations (`A → B` vs. `B → A`) across multiple backend processes on standalone MongoDB 7 without process-local mutexes or replica-set transactions.
- Stale locks expire after `10s` and release strictly by owner token.
- Graph limits enforced server-side: `MAX_TASKS_PER_PROJECT = 500`, `MAX_DEPS_PER_TASK = 50`, `MAX_GRAPH_DEPTH = 200`.

### Race-Free & Recoverable Prerequisite Unlocking
- `POST /api/tasks/:taskId/complete` atomically sets `status: 'COMPLETED'` and `needsUnlock: true` in one `findOneAndUpdate`.
- `reconcileProjectReadiness` runs under the project graph lock, checks authoritative prerequisite statuses for all `PENDING` tasks, transitions eligible tasks conditionally (`status: 'PENDING' → 'READY'`), and clears `needsUnlock` only on completed IDs observed during that pass.
- Any `needsUnlock: true` markers left by a crash are recovered automatically by `POST /api/projects/:projectId/dag/reconcile`, `POST /api/projects/:projectId/jobs/recover`, or `POST /api/projects/:projectId/jobs/claim`.

### Atomic Job Claiming & Lease Lifecycle
- `POST /api/projects/:projectId/jobs/claim` matches `{ projectId, status: 'READY' }` or expired `RUNNING` leases (`leaseExpiresAt < now` and `attempts < maxAttempts`), sorted by `{ priority: -1, createdAt: 1 }`, atomically setting `RUNNING`, `claimedBy`, `workerId`, `leaseExpiresAt`, and incrementing `attempts`.
- `complete` and `fail` enforce active lease ownership (`status: 'RUNNING'`, `claimedBy`, exact `workerId`, `attempts`, and `leaseExpiresAt >= now`).
- Failing with remaining attempts re-queues to `READY`; exhausting `maxAttempts` transitions to `FAILED`.
- Embedded `executionLogs` are capped at the latest 200 entries via `$slice: -200`.

### Recoverable Project & Task Deletion
- `deleteProject` acquires the project lock, persists `deleting: true` (blocking concurrent operations with `409 PROJECT_DELETING`), deletes project tasks, and removes the project document. Retrying `DELETE /api/projects/:projectId` after an interruption completes cleanup.
- `deleteTask` runs under the project graph lock and rejects `RUNNING` tasks (`409 TASK_RUNNING`) and tasks with dependents (`409 TASK_HAS_DEPENDENTS`).

### Security Model
- **Token storage:** Access tokens stay in memory only on the client; refresh tokens use `HttpOnly`, `SameSite=Lax`, `Path=/api/auth` cookies (`Secure` defaults to `true` when `NODE_ENV=production`).
- **Rotation & replay detection:** Only SHA-256 hashes of active refresh tokens are stored in MongoDB; reuse of a rotated cookie returns `401 REFRESH_TOKEN_REVOKED`.
- **CSRF protection:** Cookie-authenticated auth routes enforce `Sec-Fetch-Site` and `Origin`/`Referer` allowlist checks (`403 CSRF_ORIGIN_REJECTED`).
- **Rate limiting:** Fixed-window limiters protect `/api/auth/register`, `/api/auth/login`, and `/api/auth/refresh` (`429 RATE_LIMITED` + `Retry-After`), respecting `TRUST_PROXY`.
- **Fail-closed production config:** Startup rejects missing, `< 32`-character, identical, or known placeholder/dev/CI/test JWT secrets when `NODE_ENV=production` without printing secret values.
- **Demo isolation:** `seed.ts` unconditionally fails when `NODE_ENV=production`; `/login` hides demo quick-fill buttons in production builds unless `VITE_ENABLE_DEMO_LOGIN=true`.
- **Error format:** All errors return `{ "error": { "code", "message", "details?" } }`.

---

## MongoDB Indexes (`Task`)

| Index | Purpose |
| --- | --- |
| `{ projectId: 1, status: 1, priority: -1, createdAt: 1 }` | Priority/FIFO queue claiming for `READY` tasks |
| `{ status: 1, leaseExpiresAt: 1 }` | Global stale-lease recovery scan |
| `{ projectId: 1, status: 1, leaseExpiresAt: 1 }` | Project-scoped stale-lease reclaiming inside `claimNextJob` |
| `{ projectId: 1, dependsOn: 1 }` | Reverse lookup of downstream dependents |
| `{ projectId: 1, status: 1, needsUnlock: 1 }` | Fast lookup of completed tasks awaiting unlock reconciliation |

---

## API Overview

Full interactive OpenAPI 3.0 documentation is served at `/api/docs` (raw spec at `/api/docs.json`).

| Method & Path | Access | Description |
| --- | --- | --- |
| `GET /health/live` | Public | Process liveness probe |
| `GET /health/ready`, `GET /health` | Public | MongoDB readiness probe (`200` / `503`) |
| `POST /api/auth/register` | Public (rate-limited) | Register (`MEMBER` or `WORKER`), return access token, set refresh cookie |
| `POST /api/auth/login` | Public (rate-limited) | Authenticate, return access token, set refresh cookie |
| `POST /api/auth/refresh` | Cookie + CSRF check | Rotate refresh cookie and issue new access token |
| `POST /api/auth/logout` | Auth + CSRF check | Revoke refresh token hash and clear cookie |
| `GET /api/auth/me` | Auth | Current user profile |
| `GET /api/projects`, `POST /api/projects` | Auth | List member projects / create project (creator becomes `ADMIN` owner) |
| `GET /api/projects/:projectId` | Member | Project details, members, and status counts |
| `PATCH /api/projects/:projectId`, `DELETE /api/projects/:projectId` | `ADMIN` | Update project / recoverable cascading delete |
| `POST /api/projects/:projectId/members`, `DELETE .../members/:userId` | `ADMIN` | Atomically add/update role or remove non-owner member |
| `GET /api/projects/:projectId/tasks` | Member | List tasks (`?status=`, `?sort=priority\|createdAt`) |
| `POST /api/projects/:projectId/tasks` | `ADMIN`, `MEMBER` | Create task with cycle-checked `dependsOn` |
| `GET /api/projects/:projectId/dag` | Member | DAG nodes, edges, `topologicalOrder`, and `layers` |
| `POST /api/projects/:projectId/dag/reconcile` | Member | Reconcile `PENDING → READY` from persisted prerequisites |
| `POST /api/projects/:projectId/jobs/claim` | `ADMIN`, `WORKER` | Atomically claim next `READY` or expired `RUNNING` task (`200` / `204`) |
| `POST /api/projects/:projectId/jobs/recover` | `ADMIN`, `WORKER` | Mark expired exhausted leases `FAILED` and reconcile unlocks |
| `GET /api/tasks/:taskId` | Member | Task detail and embedded execution logs |
| `PATCH /api/tasks/:taskId` | `ADMIN`, `MEMBER` | Update task fields or dependencies (cycle-checked) |
| `DELETE /api/tasks/:taskId` | `ADMIN` | Delete task (rejected if `RUNNING` or has dependents) |
| `POST /api/tasks/:taskId/complete` | `ADMIN`, `WORKER` (lease owner) | Complete task and reconcile downstream readiness |
| `POST /api/tasks/:taskId/fail` | `ADMIN`, `WORKER` (lease owner) | Re-queue to `READY` if attempts remain, else `FAILED` |
| `POST /api/tasks/:taskId/retry` | `ADMIN`, `MEMBER` | Reset `FAILED` task to `READY` or `PENDING` per prerequisites |

### Project RBAC Matrix

| Capability | `ADMIN` | `MEMBER` | `WORKER` |
| --- | :---: | :---: | :---: |
| View projects, tasks, DAG, logs | Yes | Yes | Yes |
| Create / edit / retry tasks | Yes | Yes | — |
| Claim / complete / fail / recover jobs | Yes | — | Yes |
| Delete tasks, edit/delete project, manage members | Yes | — | — |

---

## Quick Start

### Docker Compose

1. Copy the environment template and set strong distinct JWT secrets:

   ```bash
   cp .env.example .env
   node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"
   ```

   For local plain-HTTP testing over `http://localhost:5173`, set `COOKIE_SECURE=false` (or `NODE_ENV=development`) in `.env`. Override `MONGO_PORT`, `BACKEND_PORT`, or `FRONTEND_PORT` if `27017`, `4000`, or `5173` are occupied.

2. Start the stack:

   ```bash
   docker compose up -d --build
   ```

3. Seed demo data (requires `NODE_ENV` other than `production`):

   ```bash
   docker compose exec backend node dist/seed.js
   ```

4. Open:
   - Frontend: `http://localhost:5173`
   - Backend API: `http://localhost:4000`
   - Readiness check: `http://localhost:5173/health/ready`
   - Swagger UI: `http://localhost:5173/api/docs`

### Local Development (Without Docker for App Processes)

Requires Node.js 24+ and a running MongoDB 7 instance.

```bash
# Backend
cd backend
cp ../.env.example .env
npm ci
npm run seed          # Optional: seeds 3 demo users and 2 DAG projects (13 tasks)
npm run dev

# Frontend (separate terminal)
cd frontend
npm ci
npm run dev           # Proxies /api and /health to http://localhost:4000
```

### Demo Credentials (Development / Test Only)

| Role | Email | Password |
| --- | --- | --- |
| `ADMIN` | `admin@taskforge.dev` | `Password123!` |
| `MEMBER` | `member@taskforge.dev` | `Password123!` |
| `WORKER` | `worker@taskforge.dev` | `Password123!` |

---

## Environment Variables

| Variable | Default | Description |
| --- | --- | --- |
| `NODE_ENV` | `development` | `development`, `test`, or `production` |
| `PORT` | `4000` | Backend HTTP port |
| `MONGODB_URI` | *(required)* | MongoDB connection URI |
| `TEST_MONGODB_URI` | *(optional)* | Override test DB URI; falls back to `mongodb-memory-server` |
| `JWT_ACCESS_SECRET` | *(required)* | Access token signing secret (`>= 32` chars; distinct from refresh secret) |
| `JWT_REFRESH_SECRET` | *(required)* | Refresh token signing secret (`>= 32` chars; distinct from access secret) |
| `JWT_ACCESS_EXPIRES_IN` | `15m` | Access token TTL |
| `JWT_REFRESH_EXPIRES_IN` | `7d` | Refresh token and cookie TTL |
| `CORS_ORIGIN` | `http://localhost:5173` | Comma-separated allowed origins |
| `COOKIE_SECURE` | `true` in prod, else `false` | `Secure` attribute on refresh cookie |
| `TRUST_PROXY` | `false` | Express `trust proxy` setting (e.g., `1` behind Nginx) |
| `AUTH_RATE_LIMIT_WINDOW_MS` | `900000` | Auth rate-limit window in ms |
| `AUTH_LOGIN_RATE_LIMIT_MAX` | `20` | Max login requests per IP per window |
| `AUTH_REGISTER_RATE_LIMIT_MAX` | `10` | Max register requests per IP per window |
| `AUTH_REFRESH_RATE_LIMIT_MAX` | `60` | Max refresh requests per IP per window |
| `DEFAULT_LEASE_DURATION_MS` | `30000` | Default worker claim lease duration in ms |
| `LOG_LEVEL` | `info` (prod), `debug` (dev), `silent` (test) | Structured log threshold |
| `MONGO_PORT` / `BACKEND_PORT` / `FRONTEND_PORT` | `27017` / `4000` / `5173` | Docker Compose host port mappings |
| `VITE_API_URL` | `""` | Frontend API base URL (empty uses Vite/Nginx proxy) |
| `VITE_ENABLE_DEMO_LOGIN` | `false` | Shows demo quick-fill buttons on `/login` in non-dev builds when `true` |

---

## Testing & Verification

Run the single deterministic verification gate from the repository root (backend & frontend strict typechecks with unused-code checks, builds, all Vitest suites, contract tests, production secret/seed fail-closed checks, zero-`any`/`window.confirm` scan, and production bundle credential scan):

```bash
node scripts/verify.mjs
```

See [ARCHITECTURE.md](ARCHITECTURE.md) for the concise system map and core invariants.

Individual package commands:

```bash
# Backend
cd backend
npm run typecheck     # tsc --noEmit (strict + noUncheckedIndexedAccess)
npm run build         # tsc -p tsconfig.build.json
npm test              # Vitest + Supertest (integration, hardening & contract tests)

# Frontend
cd frontend
npm run typecheck     # tsc --noEmit
npm test              # Vitest + Testing Library (7 component tests)
npm run build         # tsc --noEmit && vite build
```

GitHub Actions ([ci.yml](.github/workflows/ci.yml)) runs backend typecheck/build/tests against a `mongo:7` service container, production JWT-secret and demo-seed fail-closed checks, frontend typecheck/tests/build, and Docker image builds for both services.

---

## Known Limitations

- **Per-process rate limiting:** In-memory fixed-window limiters do not share state across multiple backend replicas; enforce distributed rate limiting at the reverse proxy or API gateway when scaling horizontally.
- **Multi-tab simultaneous refresh:** Strict single-use refresh rotation returns `401` to the losing tab if two browser tabs refresh the exact same cookie concurrently.
- **Lease-based graph lock:** `graphLock` uses a `10s` TTL and pre-write expiry checks rather than replica-set multi-document transactions.
- **Dependency majors:** The backend currently targets `mongoose@8` and `zod@3`.
