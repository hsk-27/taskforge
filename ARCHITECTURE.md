# TaskForge Architecture

Concise system map for contributors. See [README.md](README.md) for setup, API reference, and environment variables.

## Runtime Topology
- **Frontend (`frontend/`)**: React 19, TypeScript (`strict`, `noUnusedLocals`), Vite 6, React Router 7, Tailwind CSS 4. Served by Nginx 1.27 Alpine in Docker, proxying `/api/*` and `/health*` to `backend:4000`.
- **Backend (`backend/`)**: Node.js 24 LTS, Express 5, TypeScript (`strict`, `noUncheckedIndexedAccess`), Mongoose 8, Zod 3, `bcryptjs`, `jsonwebtoken`, `swagger-ui-express`.
- **Database**: Standalone MongoDB 7 (no replica set assumed; tests use `mongodb-memory-server` or `TEST_MONGODB_URI`).

## Backend Layers
Strict flat flow: `src/routes` → `src/controllers` → `src/services` → `src/models` → `src/middleware`.
- `src/app.ts` builds the Express app (exported for Supertest); `src/server.ts` handles DB connection and graceful shutdown.
- `src/config/`: fail-closed Zod env validation (`env.ts`), DB lifecycle (`db.ts`), OpenAPI 3.0 spec (`swagger.ts`).
- `src/controllers/`: Zod `.parse(...)` input validation, HttpOnly cookie writes, HTTP status mapping.
- `src/services/`: business rules and atomic MongoDB operations (`auth`, `project`, `graphLock`, `dag`, `task`).
- `src/middleware/`: `requestContext` (`X-Request-Id` + redacted request log), `authenticate`, `verifyCookieOrigin` (CSRF), fixed-window `createRateLimiter` (bounded `maxEntries`), centralized `errorHandler`.
- Error contract: `{ error: { code, message, details? } }`.

## Collections & Key Indexes
- `users`: unique `email`, hidden `passwordHash`, hidden SHA-256 `refreshTokenHashes[]` (max 10).
- `projects`: `ownerId`, `members[{ userId, role }]`, `graphVersion`, hidden `graphLock{ token, expiresAt }`, `deleting`. Indexed on `{ ownerId: 1 }` and `{ 'members.userId': 1 }`.
- `tasks`: `projectId`, `status`, `priority`, `dependsOn[]`, `claimedBy`, `workerId`, `leaseExpiresAt`, `attempts`, `maxAttempts`, internal `needsUnlock`, capped `executionLogs[]` (`$slice: -200`).
  - `{ projectId: 1, status: 1, priority: -1, createdAt: 1 }` (priority/FIFO queue claim)
  - `{ status: 1, leaseExpiresAt: 1 }` & `{ projectId: 1, status: 1, leaseExpiresAt: 1 }` (lease recovery/reclaim)
  - `{ projectId: 1, dependsOn: 1 }` (reverse DAG lookups)
  - `{ projectId: 1, status: 1, needsUnlock: 1 }` (unlock crash recovery)

## Core Correctness & Security Invariants
- **DAG mutation safety**: `withProjectGraphLock` acquires an expiring MongoDB lease (`10s` TTL, released strictly by owner token; release failures logged via `logger.warn`) before topology edits, readiness reconciliation, or deletion. `createTask` verifies lock ownership post-insert and deletes the task on lock loss/deletion race. Safe across multiple backend instances without replica-set transactions.
- **Graph bounds**: Iterative 3-color DFS enforces `MAX_TASKS_PER_PROJECT = 500`, `MAX_DEPS_PER_TASK = 50`, `MAX_GRAPH_DEPTH = 200`.
- **Unlock recovery**: Completing a task sets `needsUnlock: true` atomically. `reconcileProjectReadiness` promotes `PENDING → READY` under the graph lock and clears `needsUnlock` only on IDs observed during that pass.
- **Atomic claiming & lease guards**: Single `Task.findOneAndUpdate` claims `READY` or expired `RUNNING` (`attempts < maxAttempts`). `completeTask` and `failTask` verify `status`, `claimedBy`, `workerId`, `leaseExpiresAt >= now`, and `attempts`; `failTask` also guards `maxAttempts` against concurrent lowering.
- **Recoverable deletion**: `deleteProject` sets `deleting: true` under the lock (blocking writes with `409 PROJECT_DELETING`), deletes tasks, then deletes the project strictly conditioned on `graphLock.token`. Retrying completes interrupted deletes.
- **Auth & sessions**: Access JWT lives in memory only; refresh JWT lives in `HttpOnly`, `SameSite=Lax`, `Path=/api/auth` cookie (`Secure` defaults `true` in production). Definitively invalid/expired refresh tokens (`INVALID_REFRESH_TOKEN`, `REFRESH_TOKEN_EXPIRED`, `INVALID_TOKEN`) clear the cookie; `REFRESH_TOKEN_REVOKED` preserves it so a losing tab in a concurrent refresh does not wipe the winning tab's rotated cookie. Unknown-email logins run dummy `bcrypt.compare`. JWT verification pins `HS256`, and startup fails closed on invalid `JWT_*_EXPIRES_IN` durations.
- **Proxy & header safety**: `docker-compose.yml` binds the backend port to `127.0.0.1` by default (`BACKEND_BIND_HOST`) so callers cannot bypass Nginx to spoof `X-Forwarded-For`. `X-Request-Id` accepts only `/^[A-Za-z0-9._:-]{1,128}$/`. Structured logs redact secrets and preserve `Error.code` without stack traces.

## Frontend Structure
- `src/context/AuthContext.tsx`: session state using shared `sessionEpoch` guards from `api.ts` and `BroadcastChannel` cross-tab sign-out (wrapped in `try/catch`).
- `src/lib/api.ts`: typed fetch wrapper with `credentials: 'include'`, single-flight refresh serialized across tabs via `navigator.locks` when available, transient error handling (`429`/`5xx`/network errors do not force logout), and server `Date`-header clock sync (`getServerNowMs`).
- `src/components/`: `Layout`, `AuthShell`, `TaskBoard`, `ProjectSettingsModal`, `TaskModal`, `LogsDrawer`, `MembersPanel`, `DagSimulatorView` (`dag/dagGeometry.ts` with dynamic detour bottom padding, `dag/DagNodeCard.tsx`, `dag/WorkerSimulatorPanel.tsx`), `ui/` (`BrandMark`, `ConfirmDialog`, `ErrorBoundary`, `StatusSegmentBar`, `ToastProvider`, stacked `useDialogFocus`, hooks).
- `src/types/api.ts`: response/entity types verified against backend responses and OpenAPI `required[]` schemas by `backend/tests/contracts.test.ts`.
- **Unwired API utility routes** (exposed for ops/CLI/tests, not called by the UI): `GET /api/auth/me`, `GET /api/tasks/:taskId`, `POST /api/projects/:projectId/dag/reconcile`, `/health*`.

## Verification Gate
Run from repo root:
```bash
node scripts/verify.mjs
```
Executes backend strict typecheck (`--noUnusedLocals --noUnusedParameters`), build, Vitest integration/hardening/contract suites, production JWT/seed fail-closed checks, frontend strict typecheck, component tests, Vite build, zero-`any`/`window.confirm` scan, and production bundle credential scan.

## Known Limitations
- In-memory rate limiters are per Node.js process (capped at `10,000` entries); use gateway-level limiting when scaling horizontally.
- Simultaneous refresh across two browser tabs allows one winner under single-use rotation.
- ESLint and Playwright E2E are not installed; browser verification uses the live container stack.
- No LLM integrations exist (LLM evals not applicable).
