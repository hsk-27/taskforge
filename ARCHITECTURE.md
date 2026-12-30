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

## Known Limitations & Open Advisories
- **Backend npm audit (major upgrades deferred intentionally):** `npm audit` reports 8 advisories in `backend/` (3 in runtime deps, 5 dev-only; `frontend/` reports 0). All require SemVer major upgrades not applied automatically to avoid breaking changes:
  - `mongoose@8.24.15` → `9.13.7` (runtime, via `mongodb` driver: `GHSA-qmhq-mh7j-xr7c` SRV validation, `GHSA-77w5-j825-v4qm` timeout reply leak, `GHSA-c5cf-gf4q-92vj` OIDC `ALLOWED_HOSTS`). *Exposure note:* TaskForge uses direct `mongodb://` URIs without SRV or OIDC.
  - `zod@3.25.76` → `4.6.7` (runtime: `GHSA-mrhx-c7xc-m3w5` memory exhaustion on oversized collections). *Mitigation:* Express JSON body limit is `256kb` and `dependsOn` is capped at `50`.
  - `mongodb-memory-server@10.4.3` → `12.1.0` (dev-only, transitive `mongodb`).
  - `vitest@3.2.7` → `5.1.2` (dev-only, via `tinypool` `GHSA-5gmw-xhrv-c9v3`/`GHSA-85c8-ppgw-ccpr` and `@vitest/mocker` `GHSA-82fw-gwwq-j7x9`/`GHSA-qxg6-89mg-rqv8`).
- **Standalone MongoDB 7 topology:** Multi-document transactions require a replica set. TaskForge intentionally runs standalone MongoDB 7 and relies on `graphLock`, post-insert compensation, `needsUnlock`, and `deleting: true`.
- **In-memory rate limiting:** Per Node.js process (capped at `10,000` entries, IPv6 `/64`-grouped, fail-closed when all buckets are throttled). Add gateway/edge limiting for horizontal scaling (Redis excluded by design).
- **Auth CSRF & revoked-cookie tradeoffs:**
  - `verifyCookieOrigin` rejects `Sec-Fetch-Site: cross-site` and disallowed `Origin`/`Referer`, while intentionally allowing requests with neither `Origin` nor `Referer` for non-browser CLI/API clients.
  - `POST /api/auth/refresh` intentionally retains the cookie on `REFRESH_TOKEN_REVOKED` to avoid wiping a concurrent tab's rotated cookie. Browsers without `navigator.locks` may still hit a 1-winner race under simultaneous reload.
- **Tooling deferred:** ESLint and Playwright E2E are not installed (avoiding extra dependencies and browser binaries).
- **LLM evals:** Not applicable (no LLM integrations exist).
