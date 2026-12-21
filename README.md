# TaskForge

A clean, production-structured MERN + TypeScript monorepo focused on **task workflows**, **DAG dependency resolution**, **cycle detection**, and **atomic MongoDB job claiming** — intentionally built without Redis/BullMQ, Redux, or DI containers so every invariant is readable line-by-line.

## Architecture

```text
taskforge/
├── backend/                     # Node.js 24 LTS, Express 5, TypeScript (strict), Mongoose, Zod
│   ├── src/
│   │   ├── config/              # Zod env validation, DB lifecycle, OpenAPI 3.0 spec
│   │   ├── routes/              # Thin Express 5 route definitions
│   │   ├── controllers/         # Input parsing (Zod) + HTTP responses
│   │   ├── services/            # Business logic: auth, projects/RBAC, DAG engine, atomic job queue
│   │   ├── models/              # Mongoose schemas & compound indexes
│   │   ├── middleware/          # JWT auth guard & centralized error handler
│   │   ├── validators/          # Zod schemas
│   │   ├── utils/               # AppError, JWT/SHA-256 helpers, ObjectId & Zod parsing
│   │   ├── app.ts               # Express app factory (exported for Supertest)
│   │   ├── server.ts            # Process bootstrap & graceful shutdown
│   │   └── seed.ts              # Idempotent demo data script
│   └── tests/                   # Vitest + Supertest integration suite
├── frontend/                    # React 19, TypeScript (strict), Vite, React Router, Tailwind CSS
│   └── src/
│       ├── context/             # AuthContext (no Redux)
│       ├── lib/                 # Typed fetch wrapper with single-flight JWT refresh
│       ├── components/          # StatusBadge, TaskModal, LogsDrawer, DagSimulatorView, MembersPanel
│       └── pages/               # Login, Register, Projects, ProjectDetail
├── docker-compose.yml           # MongoDB 7 + backend + frontend (Nginx)
├── .github/workflows/ci.yml     # Typechecks, builds, and backend tests against Mongo 7
└── .env.example
```

## Key Engineering Highlights

### 1. Intentional MongoDB Indexes (`backend/src/models/task.model.ts`)
- `{ projectId: 1, status: 1, priority: -1, createdAt: 1 }` — accelerates queue claiming of `READY` tasks ordered by priority descending and FIFO creation order.
- `{ status: 1, leaseExpiresAt: 1 }` — supports stale-lease recovery sweeps.
- `{ projectId: 1, status: 1, leaseExpiresAt: 1 }` — project-scoped stale-lease reclaiming inside `claimNextJob`.
- `{ projectId: 1, dependsOn: 1 }` — fast reverse lookup to unlock downstream `PENDING` tasks when a prerequisite completes.

### 2. DAG Cycle Detection & Unlocking (`backend/src/services/dag.service.ts`)
- On task create/update, dependencies are validated to belong to the same project and checked via **3-color DFS** (`UNVISITED` / `VISITING` / `VISITED`). Any self-loop or cycle (e.g., `A -> B -> A`) is rejected with `400 Bad Request` (`CYCLIC_DEPENDENCY`) and includes the offending cycle path in `details`.
- Tasks with zero incomplete prerequisites start as `READY`; others start as `PENDING`.
- When a task transitions to `COMPLETED`, downstream `PENDING` candidates are unlocked via conditional `findOneAndUpdate({ _id, status: 'PENDING' }, { $set: { status: 'READY' } })` so racing completions never clobber a `RUNNING` task.
- `GET /api/projects/:projectId/dag` runs Kahn's algorithm (priority desc / FIFO tie-breaking) and returns `nodes`, `edges`, `topologicalOrder`, and `layers`.

### 3. Atomic Job Claiming & Lease Recovery (`backend/src/services/task.service.ts`)
- `POST /api/projects/:projectId/jobs/claim` executes a **single atomic** `Task.findOneAndUpdate(...)` matching `{ projectId, status: 'READY' }` OR expired `RUNNING` leases (`leaseExpiresAt < now` and `attempts < maxAttempts`), sorted by `{ priority: -1, createdAt: 1 }`, atomically transitioning to `RUNNING`, setting `claimedBy`, `workerId`, `leaseExpiresAt`, incrementing `attempts`, and appending an embedded `executionLogs` entry.
- Because MongoDB serializes document writes atomically, firing N concurrent claim requests against 1 `READY` task guarantees **exactly one** `200 OK` winner and `N-1` `204 No Content` responses.
- `POST /api/tasks/:taskId/complete` and `POST /api/tasks/:taskId/fail` verify active lease ownership (`status: 'RUNNING'`, `claimedBy`, `workerId`, `leaseExpiresAt >= now`). Failing with remaining attempts re-queues to `READY`; exhausting `maxAttempts` marks `FAILED`.
- Embedded `executionLogs` are capped to the latest 200 entries via `$slice: -200` to keep documents well under MongoDB's 16 MB limit.
- `POST /api/tasks/:taskId/retry` re-checks prerequisites and transitions to `READY` only if all dependencies are `COMPLETED` (otherwise `PENDING`).
- `DELETE /api/tasks/:taskId` guards against deleting `RUNNING` tasks atomically (`status: { $ne: 'RUNNING' }`) and rejects deleting tasks with downstream dependents.

### 4. Auth & Project-Scoped RBAC
- Passwords hashed with `bcryptjs`; short-lived JWT access tokens + rotating refresh tokens stored only as SHA-256 hashes (reused/revoked refresh tokens fail with `401 REFRESH_TOKEN_REVOKED`).
- Self-registration defaults to `MEMBER` (or `WORKER`); whoever creates a project becomes its `ownerId` and project-scoped `ADMIN`.
- Project RBAC matrix:
  - `ADMIN`: full project management, members, tasks, delete, and worker actions
  - `MEMBER`: view project/DAG, create/edit/retry tasks
  - `WORKER`: view project/DAG, claim/complete/fail jobs, recover exhausted leases

### 5. Consistent Error Format & Express 5
All validation, auth, Mongoose, and runtime errors flow through Express 5's native async error forwarding into `src/middleware/error.middleware.ts`:

```json
{
  "error": {
    "code": "CYCLIC_DEPENDENCY",
    "message": "Task dependencies must form a directed acyclic graph (DAG); cycle detected",
    "details": { "cycle": ["...", "..."] }
  }
}
```

## Quick Start (Docker Compose)

```bash
cp .env.example .env
docker compose up --build
```

Then seed the demo data (in another terminal):

```bash
docker compose exec backend node dist/seed.js
```

Open:
- **Frontend UI:** http://localhost:5173
- **Backend API:** http://localhost:4000
- **Health Check:** http://localhost:4000/health
- **Swagger OpenAPI Docs:** http://localhost:4000/api/docs

## Local Development

### Backend
```bash
cd backend
cp ../.env.example .env   # ensure MONGODB_URI points to your MongoDB 7 instance
npm install
npm run seed              # optional: loads 3 demo users + 2 DAG projects (13 tasks)
npm run dev
```

### Frontend
```bash
cd frontend
npm install
npm run dev               # proxies /api and /health to http://localhost:4000
```

## Demo Credentials (`npm run seed`)

| Role | Email | Password | Project Permissions |
| --- | --- | --- | --- |
| `ADMIN` | `admin@taskforge.dev` | `Password123!` | Full access + worker simulation |
| `MEMBER` | `member@taskforge.dev` | `Password123!` | Create/edit/retry tasks, view DAG |
| `WORKER` | `worker@taskforge.dev` | `Password123!` | Claim/complete/fail jobs, view DAG |

Seeded projects:
1. **CI/CD Release Pipeline** — 7-task DAG (Stage 0 completed, 3 parallel Stage 1 tasks `READY`, Stages 2–4 `PENDING`).
2. **Analytics Data ETL** — 6-task DAG ready to claim from Stage 0.

## Testing & Verification

```bash
cd backend
npm run typecheck         # tsc --noEmit (strict + noUncheckedIndexedAccess)
npm test                  # Vitest + Supertest (uses TEST_MONGODB_URI or mongodb-memory-server)

cd ../frontend
npm run typecheck
npm run build
```

The integration suite verifies:
- `GET /health` MongoDB status
- Register, login, refresh token rotation, and reuse rejection
- Missing, invalid, and expired JWT access tokens
- Project membership & RBAC enforcement across `ADMIN`, `MEMBER`, `WORKER`, and outsider
- Cycle detection (`A -> B -> A` and self-dependency) returning `400`
- Automatic `PENDING -> READY` unlocking only after all prerequisites complete
- **5 simultaneous `POST /jobs/claim` calls** against 1 `READY` task: exactly 1 returns `200`, 4 return `204`
- Active lease ownership enforcement, retry re-queueing, stale-lease reclaim, and attempt exhaustion
- Exhausted lease recovery sweep (`POST /jobs/recover`), safe delete/update guards (`RUNNING`, dependents, unchanged `dependsOn`), and prerequisite-aware manual retry
- Logout refresh-token revocation, OpenAPI JSON spec (`GET /api/docs.json`), and cross-project dependency rejection (`400 INVALID_DEPENDENCY`)
