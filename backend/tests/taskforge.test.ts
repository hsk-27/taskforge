import jwt from 'jsonwebtoken';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Express } from 'express';
import { createApp } from '../src/app.js';
import { connectDatabase, disconnectDatabase } from '../src/config/db.js';
import { resetAllRateLimiters } from '../src/middleware/rateLimit.middleware.js';
import { Project } from '../src/models/project.model.js';
import { Task } from '../src/models/task.model.js';
import { User } from '../src/models/user.model.js';
import { REFRESH_COOKIE_NAME } from '../src/utils/cookies.js';

interface AuthSession {
  accessToken: string;
  refreshCookie: string;
  userId: string;
}

function firstSetCookie(setCookieHeader: string | string[] | undefined): string {
  if (Array.isArray(setCookieHeader)) {
    return setCookieHeader[0] ?? '';
  }
  return setCookieHeader ?? '';
}

function extractRefreshCookie(setCookieHeader: string | string[] | undefined): string {
  const cookies = Array.isArray(setCookieHeader)
    ? setCookieHeader
    : setCookieHeader
      ? [setCookieHeader]
      : [];
  const match = cookies.find((c) => c.startsWith(`${REFRESH_COOKIE_NAME}=`));
  if (!match) {
    throw new Error(`Expected ${REFRESH_COOKIE_NAME} cookie in Set-Cookie header`);
  }
  return match.split(';')[0] ?? match;
}

describe('TaskForge API Integration Suite', () => {
  let app: Express;
  let memoryServer: MongoMemoryServer | null = null;

  beforeAll(async () => {
    let mongoUri = process.env.TEST_MONGODB_URI;
    if (!mongoUri) {
      memoryServer = await MongoMemoryServer.create();
      mongoUri = memoryServer.getUri();
      process.env.MONGODB_URI = mongoUri;
    }
    await connectDatabase(mongoUri);
    await Promise.all([User.syncIndexes(), Project.syncIndexes(), Task.syncIndexes()]);
    app = createApp();
  });

  afterAll(async () => {
    await disconnectDatabase();
    if (memoryServer) {
      await memoryServer.stop();
    }
  });

  beforeEach(async () => {
    resetAllRateLimiters();
    await Promise.all([User.deleteMany({}), Project.deleteMany({}), Task.deleteMany({})]);
  });

  async function registerAndLogin(
    name: string,
    email: string,
    role: 'MEMBER' | 'WORKER' = 'MEMBER'
  ): Promise<AuthSession> {
    const res = await request(app)
      .post('/api/auth/register')
      .send({ name, email, password: 'Password123!', role })
      .expect(201);

    expect(res.body.refreshToken).toBeUndefined();
    return {
      accessToken: res.body.accessToken as string,
      refreshCookie: extractRefreshCookie(res.headers['set-cookie']),
      userId: res.body.user.id as string,
    };
  }

  async function createProjectWithRoles(): Promise<{
    projectId: string;
    admin: AuthSession;
    member: AuthSession;
    worker: AuthSession;
    outsider: AuthSession;
  }> {
    const admin = await registerAndLogin('Owner Admin', 'owner@example.com', 'MEMBER');
    const member = await registerAndLogin('Team Member', 'member@example.com', 'MEMBER');
    const worker = await registerAndLogin('Queue Worker', 'worker@example.com', 'WORKER');
    const outsider = await registerAndLogin('Outsider User', 'outsider@example.com', 'MEMBER');

    const projRes = await request(app)
      .post('/api/projects')
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .send({ name: 'Pipeline Alpha', description: 'Integration test DAG project' })
      .expect(201);

    const projectId = projRes.body.project.id as string;

    await request(app)
      .post(`/api/projects/${projectId}/members`)
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .send({ email: 'member@example.com', role: 'MEMBER' })
      .expect(200);

    await request(app)
      .post(`/api/projects/${projectId}/members`)
      .set('Authorization', `Bearer ${admin.accessToken}`)
      .send({ email: 'worker@example.com', role: 'WORKER' })
      .expect(200);

    return { projectId, admin, member, worker, outsider };
  }

  describe('Health & Auth / JWT / RBAC', () => {
    it('reports liveness, readiness, and request ID headers', async () => {
      const live = await request(app).get('/health/live').expect(200);
      expect(live.body.status).toBe('ok');
      expect(live.headers['x-request-id']).toBeTruthy();

      const ready = await request(app).get('/health/ready').expect(200);
      expect(ready.body.status).toBe('ok');
      expect(ready.body.database).toBe('connected');

      const res = await request(app).get('/health').set('X-Request-Id', 'req-123').expect(200);
      expect(res.body.status).toBe('ok');
      expect(res.body.database).toBe('connected');
      expect(res.headers['x-request-id']).toBe('req-123');
    });

    it('registers, logs in via HttpOnly cookie, rotates refresh token, and rejects reuse', async () => {
      const registered = await registerAndLogin('Alice Dev', 'alice@example.com', 'MEMBER');

      const loginRes = await request(app)
        .post('/api/auth/login')
        .send({ email: 'alice@example.com', password: 'Password123!' })
        .expect(200);
      expect(loginRes.body.accessToken).toBeTruthy();
      expect(loginRes.body.refreshToken).toBeUndefined();

      const rawSetCookie = firstSetCookie(loginRes.headers['set-cookie']);
      expect(rawSetCookie).toContain('HttpOnly');
      expect(rawSetCookie).toContain('SameSite=Lax');
      expect(rawSetCookie).toContain('Path=/api/auth');

      const refreshRes = await request(app)
        .post('/api/auth/refresh')
        .set('Cookie', registered.refreshCookie)
        .expect(200);

      const nextCookie = extractRefreshCookie(refreshRes.headers['set-cookie']);
      expect(nextCookie).not.toBe(registered.refreshCookie);

      // Reusing the rotated cookie must be rejected.
      const reuseRes = await request(app)
        .post('/api/auth/refresh')
        .set('Cookie', registered.refreshCookie)
        .expect(401);
      expect(reuseRes.body.error.code).toBe('REFRESH_TOKEN_REVOKED');
    });

    it('rejects missing, invalid, and expired JWT access tokens', async () => {
      await request(app).get('/api/projects').expect(401);

      await request(app)
        .get('/api/projects')
        .set('Authorization', 'Bearer not-a-real-token')
        .expect(401);

      const expiredToken = jwt.sign(
        { sub: '507f1f77bcf86cd799439011', email: 'exp@example.com', role: 'MEMBER', type: 'access' },
        process.env.JWT_ACCESS_SECRET as string,
        { expiresIn: -10 }
      );

      const res = await request(app)
        .get('/api/projects')
        .set('Authorization', `Bearer ${expiredToken}`)
        .expect(401);
      expect(res.body.error.code).toBe('TOKEN_EXPIRED');
    });

    it('enforces project membership and role-based access control', async () => {
      const { projectId, member, worker, outsider } = await createProjectWithRoles();

      await request(app)
        .get(`/api/projects/${projectId}`)
        .set('Authorization', `Bearer ${outsider.accessToken}`)
        .expect(403);

      await request(app)
        .post(`/api/projects/${projectId}/tasks`)
        .set('Authorization', `Bearer ${worker.accessToken}`)
        .send({ title: 'Unauthorized task' })
        .expect(403);

      const taskRes = await request(app)
        .post(`/api/projects/${projectId}/tasks`)
        .set('Authorization', `Bearer ${member.accessToken}`)
        .send({ title: 'Authorized member task' })
        .expect(201);
      expect(taskRes.body.task.status).toBe('READY');

      await request(app)
        .post(`/api/projects/${projectId}/jobs/claim`)
        .set('Authorization', `Bearer ${member.accessToken}`)
        .send({})
        .expect(403);

      await request(app)
        .delete(`/api/projects/${projectId}`)
        .set('Authorization', `Bearer ${member.accessToken}`)
        .expect(403);
    });
  });

  describe('DAG Cycle Detection & Automatic Unlock', () => {
    it('rejects cyclic dependency A -> B -> A with 400 Bad Request', async () => {
      const { projectId, admin } = await createProjectWithRoles();

      const taskARes = await request(app)
        .post(`/api/projects/${projectId}/tasks`)
        .set('Authorization', `Bearer ${admin.accessToken}`)
        .send({ title: 'Task A', priority: 5 })
        .expect(201);
      const taskAId = taskARes.body.task.id as string;

      const taskBRes = await request(app)
        .post(`/api/projects/${projectId}/tasks`)
        .set('Authorization', `Bearer ${admin.accessToken}`)
        .send({ title: 'Task B', priority: 5, dependsOn: [taskAId] })
        .expect(201);
      const taskBId = taskBRes.body.task.id as string;

      const cycleRes = await request(app)
        .patch(`/api/tasks/${taskAId}`)
        .set('Authorization', `Bearer ${admin.accessToken}`)
        .send({ dependsOn: [taskBId] })
        .expect(400);

      expect(cycleRes.body.error.code).toBe('CYCLIC_DEPENDENCY');
      expect(Array.isArray(cycleRes.body.error.details.cycle)).toBe(true);

      await request(app)
        .patch(`/api/tasks/${taskAId}`)
        .set('Authorization', `Bearer ${admin.accessToken}`)
        .send({ dependsOn: [taskAId] })
        .expect(400);
    });

    it('unlocks dependent PENDING task to READY only after all prerequisites complete', async () => {
      const { projectId, admin, worker } = await createProjectWithRoles();

      const aRes = await request(app)
        .post(`/api/projects/${projectId}/tasks`)
        .set('Authorization', `Bearer ${admin.accessToken}`)
        .send({ title: 'Extract A', priority: 10 })
        .expect(201);
      const taskAId = aRes.body.task.id as string;

      const bRes = await request(app)
        .post(`/api/projects/${projectId}/tasks`)
        .set('Authorization', `Bearer ${admin.accessToken}`)
        .send({ title: 'Extract B', priority: 8 })
        .expect(201);
      const taskBId = bRes.body.task.id as string;

      const cRes = await request(app)
        .post(`/api/projects/${projectId}/tasks`)
        .set('Authorization', `Bearer ${admin.accessToken}`)
        .send({ title: 'Merge C', priority: 9, dependsOn: [taskAId, taskBId] })
        .expect(201);
      const taskCId = cRes.body.task.id as string;

      expect(aRes.body.task.status).toBe('READY');
      expect(bRes.body.task.status).toBe('READY');
      expect(cRes.body.task.status).toBe('PENDING');

      const dagRes = await request(app)
        .get(`/api/projects/${projectId}/dag`)
        .set('Authorization', `Bearer ${worker.accessToken}`)
        .expect(200);
      expect(dagRes.body.edges).toHaveLength(2);
      expect(dagRes.body.layers).toHaveLength(2);
      expect(dagRes.body.topologicalOrder.indexOf(taskCId)).toBe(2);

      const claim1 = await request(app)
        .post(`/api/projects/${projectId}/jobs/claim`)
        .set('Authorization', `Bearer ${worker.accessToken}`)
        .send({ workerId: 'worker-1' })
        .expect(200);
      expect(claim1.body.task.id).toBe(taskAId);

      const complete1 = await request(app)
        .post(`/api/tasks/${taskAId}/complete`)
        .set('Authorization', `Bearer ${worker.accessToken}`)
        .send({ workerId: 'worker-1', message: 'Extracted A rows' })
        .expect(200);
      expect(complete1.body.unlockedTasks).toHaveLength(0);

      const cMid = await request(app)
        .get(`/api/tasks/${taskCId}`)
        .set('Authorization', `Bearer ${worker.accessToken}`)
        .expect(200);
      expect(cMid.body.task.status).toBe('PENDING');

      const claim2 = await request(app)
        .post(`/api/projects/${projectId}/jobs/claim`)
        .set('Authorization', `Bearer ${worker.accessToken}`)
        .send({ workerId: 'worker-1' })
        .expect(200);
      expect(claim2.body.task.id).toBe(taskBId);

      const complete2 = await request(app)
        .post(`/api/tasks/${taskBId}/complete`)
        .set('Authorization', `Bearer ${worker.accessToken}`)
        .send({ workerId: 'worker-1', message: 'Extracted B rows' })
        .expect(200);
      expect(complete2.body.unlockedTasks).toHaveLength(1);
      expect(complete2.body.unlockedTasks[0].id).toBe(taskCId);
      expect(complete2.body.unlockedTasks[0].status).toBe('READY');
    });
  });

  describe('Atomic Job Claiming & Lease Recovery', () => {
    it('guarantees exactly ONE winner when 5 workers simultaneously claim 1 READY task', async () => {
      const { projectId, admin, worker } = await createProjectWithRoles();

      const taskRes = await request(app)
        .post(`/api/projects/${projectId}/tasks`)
        .set('Authorization', `Bearer ${admin.accessToken}`)
        .send({ title: 'Single Claimable Job', priority: 10 })
        .expect(201);
      const taskId = taskRes.body.task.id as string;

      const responses = await Promise.all(
        [1, 2, 3, 4, 5].map((i) =>
          request(app)
            .post(`/api/projects/${projectId}/jobs/claim`)
            .set('Authorization', `Bearer ${worker.accessToken}`)
            .send({ workerId: `worker-${i}`, leaseDurationMs: 30_000 })
        )
      );

      const winners = responses.filter((r) => r.status === 200);
      const losers = responses.filter((r) => r.status === 204);

      expect(winners).toHaveLength(1);
      expect(losers).toHaveLength(4);
      expect(winners[0]?.body.task.id).toBe(taskId);
      expect(winners[0]?.body.task.status).toBe('RUNNING');
      expect(winners[0]?.body.task.attempts).toBe(1);
    });

    it('enforces lease ownership, retries on failure, and reclaims expired leases', async () => {
      const { projectId, admin, worker } = await createProjectWithRoles();

      const taskRes = await request(app)
        .post(`/api/projects/${projectId}/tasks`)
        .set('Authorization', `Bearer ${admin.accessToken}`)
        .send({ title: 'Retryable Job', maxAttempts: 2 })
        .expect(201);
      const taskId = taskRes.body.task.id as string;

      const claim1 = await request(app)
        .post(`/api/projects/${projectId}/jobs/claim`)
        .set('Authorization', `Bearer ${worker.accessToken}`)
        .send({ workerId: 'worker-alpha', leaseDurationMs: 30_000 })
        .expect(200);
      expect(claim1.body.task.attempts).toBe(1);

      const hijackRes = await request(app)
        .post(`/api/tasks/${taskId}/complete`)
        .set('Authorization', `Bearer ${worker.accessToken}`)
        .send({ workerId: 'worker-beta' })
        .expect(409);
      expect(hijackRes.body.error.code).toBe('LEASE_NOT_OWNED');

      const fail1 = await request(app)
        .post(`/api/tasks/${taskId}/fail`)
        .set('Authorization', `Bearer ${worker.accessToken}`)
        .send({ workerId: 'worker-alpha', message: 'Transient timeout' })
        .expect(200);
      expect(fail1.body.requeued).toBe(true);
      expect(fail1.body.task.status).toBe('READY');

      await Task.updateOne(
        { _id: taskId },
        {
          $set: {
            status: 'RUNNING',
            claimedBy: new mongoose.Types.ObjectId(worker.userId),
            workerId: 'worker-alpha',
            leaseExpiresAt: new Date(Date.now() - 5_000),
          },
        }
      );

      const reclaim = await request(app)
        .post(`/api/projects/${projectId}/jobs/claim`)
        .set('Authorization', `Bearer ${worker.accessToken}`)
        .send({ workerId: 'worker-beta', leaseDurationMs: 30_000 })
        .expect(200);
      expect(reclaim.body.task.id).toBe(taskId);
      expect(reclaim.body.task.workerId).toBe('worker-beta');
      expect(reclaim.body.task.attempts).toBe(2);

      const fail2 = await request(app)
        .post(`/api/tasks/${taskId}/fail`)
        .set('Authorization', `Bearer ${worker.accessToken}`)
        .send({ workerId: 'worker-beta', message: 'Fatal error' })
        .expect(200);
      expect(fail2.body.requeued).toBe(false);
      expect(fail2.body.task.status).toBe('FAILED');
      expect(fail2.body.task.executionLogs.length).toBeGreaterThanOrEqual(4);
    });

    it('recovers expired leases with exhausted attempts and rejects unsafe deletes/edits', async () => {
      const { projectId, admin, worker } = await createProjectWithRoles();

      const parentRes = await request(app)
        .post(`/api/projects/${projectId}/tasks`)
        .set('Authorization', `Bearer ${admin.accessToken}`)
        .send({ title: 'Parent Task', maxAttempts: 1 })
        .expect(201);
      const parentId = parentRes.body.task.id as string;

      const childRes = await request(app)
        .post(`/api/projects/${projectId}/tasks`)
        .set('Authorization', `Bearer ${admin.accessToken}`)
        .send({ title: 'Child Task', dependsOn: [parentId] })
        .expect(201);
      const childId = childRes.body.task.id as string;

      const depDelRes = await request(app)
        .delete(`/api/tasks/${parentId}`)
        .set('Authorization', `Bearer ${admin.accessToken}`)
        .expect(409);
      expect(depDelRes.body.error.code).toBe('TASK_HAS_DEPENDENTS');

      await request(app)
        .post(`/api/projects/${projectId}/jobs/claim`)
        .set('Authorization', `Bearer ${worker.accessToken}`)
        .send({ workerId: 'worker-1' })
        .expect(200);

      const runDelRes = await request(app)
        .delete(`/api/tasks/${parentId}`)
        .set('Authorization', `Bearer ${admin.accessToken}`)
        .expect(409);
      expect(runDelRes.body.error.code).toBe('TASK_RUNNING');

      await request(app)
        .patch(`/api/tasks/${parentId}`)
        .set('Authorization', `Bearer ${admin.accessToken}`)
        .send({ title: 'Parent Task Renamed', dependsOn: [] })
        .expect(200);

      const depEditRes = await request(app)
        .patch(`/api/tasks/${parentId}`)
        .set('Authorization', `Bearer ${admin.accessToken}`)
        .send({ dependsOn: [childId] })
        .expect(409);
      expect(depEditRes.body.error.code).toBe('INVALID_TASK_STATE');

      await Task.updateOne(
        { _id: parentId },
        { $set: { leaseExpiresAt: new Date(Date.now() - 5_000) } }
      );
      const recoverRes = await request(app)
        .post(`/api/projects/${projectId}/jobs/recover`)
        .set('Authorization', `Bearer ${worker.accessToken}`)
        .expect(200);
      expect(recoverRes.body.failedCount).toBe(1);

      await Task.updateOne({ _id: childId }, { $set: { status: 'FAILED', attempts: 1 } });
      const retryChild = await request(app)
        .post(`/api/tasks/${childId}/retry`)
        .set('Authorization', `Bearer ${admin.accessToken}`)
        .expect(200);
      expect(retryChild.body.task.status).toBe('PENDING');
    });
  });

  describe('Additional Edge Cases', () => {
    it('revokes refresh cookie on logout, clears cookie, and serves OpenAPI spec', async () => {
      const user = await registerAndLogin('Logout User', 'logout@example.com', 'MEMBER');

      const logoutRes = await request(app)
        .post('/api/auth/logout')
        .set('Authorization', `Bearer ${user.accessToken}`)
        .set('Cookie', user.refreshCookie)
        .expect(204);

      const clearedCookie = firstSetCookie(logoutRes.headers['set-cookie']);
      expect(clearedCookie).toContain(`${REFRESH_COOKIE_NAME}=;`);

      await request(app)
        .post('/api/auth/refresh')
        .set('Cookie', user.refreshCookie)
        .expect(401);

      const specRes = await request(app).get('/api/docs.json').expect(200);
      expect(specRes.body.openapi).toBe('3.0.3');
      expect(specRes.body.paths['/api/projects/{projectId}/jobs/claim']).toBeTruthy();
      expect(specRes.body.paths['/api/projects/{projectId}/dag/reconcile']).toBeTruthy();
      expect(specRes.body.paths['/health/live']).toBeTruthy();
      expect(specRes.body.paths['/health/ready']).toBeTruthy();
    });

    it('rejects cross-project dependencies with 400 INVALID_DEPENDENCY', async () => {
      const { projectId: projA, admin } = await createProjectWithRoles();

      const projBRes = await request(app)
        .post('/api/projects')
        .set('Authorization', `Bearer ${admin.accessToken}`)
        .send({ name: 'Project B' })
        .expect(201);
      const projB = projBRes.body.project.id as string;

      const taskInB = await request(app)
        .post(`/api/projects/${projB}/tasks`)
        .set('Authorization', `Bearer ${admin.accessToken}`)
        .send({ title: 'Task in B' })
        .expect(201);

      const res = await request(app)
        .post(`/api/projects/${projA}/tasks`)
        .set('Authorization', `Bearer ${admin.accessToken}`)
        .send({ title: 'Cross-project task', dependsOn: [taskInB.body.task.id as string] })
        .expect(400);
      expect(res.body.error.code).toBe('INVALID_DEPENDENCY');
    });

    it('avoids duplicate members under concurrent additions and supports project edit/delete', async () => {
      const { projectId, admin, member, outsider } = await createProjectWithRoles();

      await Promise.all(
        (['MEMBER', 'WORKER', 'MEMBER', 'WORKER'] as const).map((role) =>
          request(app)
            .post(`/api/projects/${projectId}/members`)
            .set('Authorization', `Bearer ${admin.accessToken}`)
            .send({ email: 'outsider@example.com', role })
            .expect(200)
        )
      );

      const detailRes = await request(app)
        .get(`/api/projects/${projectId}`)
        .set('Authorization', `Bearer ${admin.accessToken}`)
        .expect(200);
      const matches = (detailRes.body.project.members as Array<{ userId: string }>).filter(
        (m) => m.userId === outsider.userId
      );
      expect(matches).toHaveLength(1);

      await request(app)
        .patch(`/api/projects/${projectId}`)
        .set('Authorization', `Bearer ${member.accessToken}`)
        .send({ name: 'Blocked Rename' })
        .expect(403);

      const updatedRes = await request(app)
        .patch(`/api/projects/${projectId}`)
        .set('Authorization', `Bearer ${admin.accessToken}`)
        .send({ name: 'Renamed Pipeline' })
        .expect(200);
      expect(updatedRes.body.project.name).toBe('Renamed Pipeline');

      await request(app)
        .post(`/api/projects/${projectId}/tasks`)
        .set('Authorization', `Bearer ${admin.accessToken}`)
        .send({ title: 'Cascade Test Task' })
        .expect(201);
      await request(app)
        .delete(`/api/projects/${projectId}`)
        .set('Authorization', `Bearer ${admin.accessToken}`)
        .expect(204);
      expect(await Task.countDocuments({ projectId })).toBe(0);
    });

    it('sorts tasks by priority (default) or createdAt (FIFO)', async () => {
      const { projectId, admin } = await createProjectWithRoles();

      const low = await request(app)
        .post(`/api/projects/${projectId}/tasks`)
        .set('Authorization', `Bearer ${admin.accessToken}`)
        .send({ title: 'Low First', priority: 2 })
        .expect(201);
      const high = await request(app)
        .post(`/api/projects/${projectId}/tasks`)
        .set('Authorization', `Bearer ${admin.accessToken}`)
        .send({ title: 'High Second', priority: 9 })
        .expect(201);

      const byPriority = await request(app)
        .get(`/api/projects/${projectId}/tasks?sort=priority`)
        .set('Authorization', `Bearer ${admin.accessToken}`)
        .expect(200);
      expect(byPriority.body.tasks[0].id).toBe(high.body.task.id);

      const byCreated = await request(app)
        .get(`/api/projects/${projectId}/tasks?sort=createdAt`)
        .set('Authorization', `Bearer ${admin.accessToken}`)
        .expect(200);
      expect(byCreated.body.tasks[0].id).toBe(low.body.task.id);
    });
  });
});
