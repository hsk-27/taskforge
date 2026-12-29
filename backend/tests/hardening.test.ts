import express from 'express';
import jwt from 'jsonwebtoken';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Express } from 'express';
import { createApp } from '../src/app.js';
import { connectDatabase, disconnectDatabase } from '../src/config/db.js';
import { env, validateEnv } from '../src/config/env.js';
import { errorHandler } from '../src/middleware/error.middleware.js';
import { createRateLimiter, resetAllRateLimiters } from '../src/middleware/rateLimit.middleware.js';
import { Project } from '../src/models/project.model.js';
import { Task } from '../src/models/task.model.js';
import { User } from '../src/models/user.model.js';
import {
  buildDagView,
  MAX_DEPS_PER_TASK,
  MAX_GRAPH_DEPTH,
  MAX_TASKS_PER_PROJECT,
  validateDependencies,
} from '../src/services/dag.service.js';
import { REFRESH_COOKIE_NAME } from '../src/utils/cookies.js';
import { verifyAccessToken } from '../src/utils/jwt.js';
import { logger } from '../src/utils/logger.js';
import { toObjectId } from '../src/utils/objectId.js';
import { assertSafeSeedEnvironment } from '../src/utils/seedGuard.js';
import * as projectService from '../src/services/project.service.js';
import * as taskService from '../src/services/task.service.js';

function getCookiePair(setCookieHeader: string | string[] | undefined): string {
  const list = Array.isArray(setCookieHeader)
    ? setCookieHeader
    : setCookieHeader
      ? [setCookieHeader]
      : [];
  const match = list.find((c) => c.startsWith(`${REFRESH_COOKIE_NAME}=`));
  if (!match) {
    throw new Error('Refresh cookie missing');
  }
  return match.split(';')[0] ?? match;
}

describe('TaskForge Hardening & Regression Suite', () => {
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

  async function setupProject(): Promise<{
    projectId: string;
    adminToken: string;
    adminCookie: string;
    workerToken: string;
    workerId: string;
  }> {
    const adminRes = await request(app)
      .post('/api/auth/register')
      .send({ name: 'Admin Owner', email: 'admin@test.local', password: 'Password123!', role: 'MEMBER' })
      .expect(201);
    const workerRes = await request(app)
      .post('/api/auth/register')
      .send({ name: 'Worker Bot', email: 'worker@test.local', password: 'Password123!', role: 'WORKER' })
      .expect(201);

    const projRes = await request(app)
      .post('/api/projects')
      .set('Authorization', `Bearer ${adminRes.body.accessToken as string}`)
      .send({ name: 'Hardening Project' })
      .expect(201);
    const projectId = projRes.body.project.id as string;

    await request(app)
      .post(`/api/projects/${projectId}/members`)
      .set('Authorization', `Bearer ${adminRes.body.accessToken as string}`)
      .send({ email: 'worker@test.local', role: 'WORKER' })
      .expect(200);

    return {
      projectId,
      adminToken: adminRes.body.accessToken as string,
      adminCookie: getCookiePair(adminRes.headers['set-cookie']),
      workerToken: workerRes.body.accessToken as string,
      workerId: workerRes.body.user.id as string,
    };
  }

  describe('P0 — Production env validation & demo seed guard', () => {
    it('rejects missing, known-default, placeholder, and identical JWT secrets in production', () => {
      const base = {
        NODE_ENV: 'production',
        MONGODB_URI: 'mongodb://mongo:27017/taskforge',
      };

      expect(() => validateEnv(base)).toThrow(/JWT_ACCESS_SECRET/);

      const knownDev = 'taskforge-dev-access-secret-please-override-32ch';
      expect(() =>
        validateEnv({
          ...base,
          JWT_ACCESS_SECRET: knownDev,
          JWT_REFRESH_SECRET: '9fK2mP7xQ4vL8nR1wT6yB3cD5eG0hJ2kM4pS7uX9zA1bC3dE',
        })
      ).toThrow(/placeholder|development/);

      // Error messages must never leak the actual secret value.
      try {
        validateEnv({
          ...base,
          JWT_ACCESS_SECRET: 'super-secret-change-me-value-1234567890',
          JWT_REFRESH_SECRET: '9fK2mP7xQ4vL8nR1wT6yB3cD5eG0hJ2kM4pS7uX9zA1bC3dE',
        });
        expect.unreachable('Expected validateEnv to throw');
      } catch (err) {
        expect((err as Error).message).not.toContain('super-secret-change-me-value');
      }

      const identical = 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8S9t0U1v2W3x4';
      expect(() =>
        validateEnv({ ...base, JWT_ACCESS_SECRET: identical, JWT_REFRESH_SECRET: identical })
      ).toThrow(/distinct/);

      const valid = validateEnv({
        ...base,
        JWT_ACCESS_SECRET: 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8S9t0U1v2W3x4',
        JWT_REFRESH_SECRET: 'Z9y8X7w6V5u4T3s2R1q0P9o8N7m6L5k4J3i2H1g0F9e8D7c6',
      });
      expect(valid.COOKIE_SECURE).toBe(true);
    });

    it('allows convenient development defaults while blocking demo seed in production', () => {
      const devEnv = validateEnv({
        NODE_ENV: 'development',
        MONGODB_URI: 'mongodb://localhost:27017/taskforge',
        JWT_ACCESS_SECRET: 'change-me-access-secret-minimum-32-chars',
        JWT_REFRESH_SECRET: 'change-me-refresh-secret-minimum-32-chars',
      });
      expect(devEnv.COOKIE_SECURE).toBe(false);

      expect(() => assertSafeSeedEnvironment('production')).toThrow(/production/);
      expect(() => assertSafeSeedEnvironment('development')).not.toThrow();
      expect(() => assertSafeSeedEnvironment('test')).not.toThrow();
    });

    it('rejects malformed JWT expiration durations at startup', () => {
      const base = {
        NODE_ENV: 'development',
        MONGODB_URI: 'mongodb://localhost:27017/taskforge',
        JWT_ACCESS_SECRET: 'change-me-access-secret-minimum-32-chars',
        JWT_REFRESH_SECRET: 'change-me-refresh-secret-minimum-32-chars',
      };
      expect(() => validateEnv({ ...base, JWT_ACCESS_EXPIRES_IN: 'not-a-duration' })).toThrow(
        /JWT_ACCESS_EXPIRES_IN/
      );
      expect(() => validateEnv({ ...base, JWT_REFRESH_EXPIRES_IN: '7w' })).toThrow(
        /JWT_REFRESH_EXPIRES_IN/
      );
    });
  });

  describe('P0 — DAG mutation concurrency', () => {
    it('never creates a 2-node cycle under concurrent opposing dependency updates', async () => {
      const { projectId, adminToken } = await setupProject();

      const aRes = await request(app)
        .post(`/api/projects/${projectId}/tasks`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ title: 'Node A' })
        .expect(201);
      const bRes = await request(app)
        .post(`/api/projects/${projectId}/tasks`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ title: 'Node B' })
        .expect(201);

      const aId = aRes.body.task.id as string;
      const bId = bRes.body.task.id as string;

      // Run 12 concurrent opposing mutation rounds to reliably hit the race window.
      for (let round = 0; round < 12; round++) {
        await Task.updateMany({ projectId }, { $set: { dependsOn: [], status: 'READY' } });

        const [r1, r2] = await Promise.all([
          request(app)
            .patch(`/api/tasks/${aId}`)
            .set('Authorization', `Bearer ${adminToken}`)
            .send({ dependsOn: [bId] }),
          request(app)
            .patch(`/api/tasks/${bId}`)
            .set('Authorization', `Bearer ${adminToken}`)
            .send({ dependsOn: [aId] }),
        ]);

        const statuses = [r1.status, r2.status].sort();
        expect(statuses).toEqual([200, 400]);

        const failed = r1.status === 400 ? r1 : r2;
        expect(failed.body.error.code).toBe('CYCLIC_DEPENDENCY');

        // Verify persisted graph never contains both opposing edges and sorts cleanly.
        const [aDoc, bDoc, allTasks] = await Promise.all([
          Task.findById(aId).lean(),
          Task.findById(bId).lean(),
          Task.find({ projectId }),
        ]);
        const aDeps = aDoc?.dependsOn.map((d) => d.toString()) ?? [];
        const bDeps = bDoc?.dependsOn.map((d) => d.toString()) ?? [];
        expect(aDeps.includes(bId) && bDeps.includes(aId)).toBe(false);
        expect(() => buildDagView(allTasks)).not.toThrow();
      }
    });

    it('isolates graph mutations across projects and deduplicates duplicate dependency edges', async () => {
      const { projectId: p1, adminToken } = await setupProject();
      const p2Res = await request(app)
        .post('/api/projects')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ name: 'Second Project' })
        .expect(201);
      const p2 = p2Res.body.project.id as string;

      const [t1, t2] = await Promise.all([
        request(app)
          .post(`/api/projects/${p1}/tasks`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ title: 'P1 Root' })
          .expect(201),
        request(app)
          .post(`/api/projects/${p2}/tasks`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ title: 'P2 Root' })
          .expect(201),
      ]);

      const t1Id = t1.body.task.id as string;
      const dupChild = await request(app)
        .post(`/api/projects/${p1}/tasks`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ title: 'Dup Child', dependsOn: [t1Id, t1Id] })
        .expect(201);
      expect(dupChild.body.task.dependsOn).toEqual([t1Id]);
      expect(t2.body.task.projectId).toBe(p2);
    });
  });

  describe('P0 — Concurrent prerequisite unlocking & crash recovery', () => {
    it('always unlocks C when A and B complete concurrently and stays idempotent', async () => {
      const { projectId, adminToken, workerToken } = await setupProject();

      const aId = (
        await request(app)
          .post(`/api/projects/${projectId}/tasks`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ title: 'Prereq A' })
          .expect(201)
      ).body.task.id as string;
      const bId = (
        await request(app)
          .post(`/api/projects/${projectId}/tasks`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ title: 'Prereq B' })
          .expect(201)
      ).body.task.id as string;
      const cId = (
        await request(app)
          .post(`/api/projects/${projectId}/tasks`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ title: 'Join C', dependsOn: [aId, bId] })
          .expect(201)
      ).body.task.id as string;

      for (let round = 0; round < 10; round++) {
        await Promise.all([
          Task.updateOne({ _id: aId }, { $set: { status: 'READY', attempts: 0, claimedBy: null, workerId: null, leaseExpiresAt: null, needsUnlock: false } }),
          Task.updateOne({ _id: bId }, { $set: { status: 'READY', attempts: 0, claimedBy: null, workerId: null, leaseExpiresAt: null, needsUnlock: false } }),
          Task.updateOne({ _id: cId }, { $set: { status: 'PENDING', attempts: 0, claimedBy: null, workerId: null, leaseExpiresAt: null, needsUnlock: false } }),
        ]);

        const claimA = await request(app)
          .post(`/api/projects/${projectId}/jobs/claim`)
          .set('Authorization', `Bearer ${workerToken}`)
          .send({ workerId: 'w-a' })
          .expect(200);
        const claimB = await request(app)
          .post(`/api/projects/${projectId}/jobs/claim`)
          .set('Authorization', `Bearer ${workerToken}`)
          .send({ workerId: 'w-b' })
          .expect(200);

        const [done1, done2] = await Promise.all([
          request(app)
            .post(`/api/tasks/${claimA.body.task.id as string}/complete`)
            .set('Authorization', `Bearer ${workerToken}`)
            .send({ workerId: 'w-a' })
            .expect(200),
          request(app)
            .post(`/api/tasks/${claimB.body.task.id as string}/complete`)
            .set('Authorization', `Bearer ${workerToken}`)
            .send({ workerId: 'w-b' })
            .expect(200),
        ]);

        const totalUnlocked =
          (done1.body.unlockedTasks as unknown[]).length +
          (done2.body.unlockedTasks as unknown[]).length;
        expect(totalUnlocked).toBe(1);

        const cDoc = await Task.findById(cId).lean();
        expect(cDoc?.status).toBe('READY');

        // Repeated reconcile calls are safe and idempotent.
        const rec = await request(app)
          .post(`/api/projects/${projectId}/dag/reconcile`)
          .set('Authorization', `Bearer ${workerToken}`)
          .expect(200);
        expect(rec.body.unlockedTasks).toHaveLength(0);
      }
    });

    it('recovers durable needsUnlock markers after a simulated post-completion crash', async () => {
      const { projectId, adminToken, workerToken } = await setupProject();

      const aId = (
        await request(app)
          .post(`/api/projects/${projectId}/tasks`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ title: 'A' })
          .expect(201)
      ).body.task.id as string;
      const bId = (
        await request(app)
          .post(`/api/projects/${projectId}/tasks`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ title: 'B' })
          .expect(201)
      ).body.task.id as string;
      const cId = (
        await request(app)
          .post(`/api/projects/${projectId}/tasks`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ title: 'C', dependsOn: [aId, bId] })
          .expect(201)
      ).body.task.id as string;

      // Simulate both completions persisting with needsUnlock: true before crash.
      await Task.updateMany(
        { _id: { $in: [aId, bId] } },
        { $set: { status: 'COMPLETED', needsUnlock: true } }
      );
      expect((await Task.findById(cId).lean())?.status).toBe('PENDING');

      // claimNextJob must automatically detect needsUnlock, reconcile, and claim C.
      const claimed = await request(app)
        .post(`/api/projects/${projectId}/jobs/claim`)
        .set('Authorization', `Bearer ${workerToken}`)
        .send({ workerId: 'recovery-worker' })
        .expect(200);

      expect(claimed.body.task.id).toBe(cId);
      const dirtyCount = await Task.countDocuments({ projectId, needsUnlock: true });
      expect(dirtyCount).toBe(0);
    });
  });

  describe('P1 — Project & task deletion consistency', () => {
    it('blocks requests during partial deletion and completes cleanup on retry', async () => {
      const { projectId, adminToken } = await setupProject();

      await request(app)
        .post(`/api/projects/${projectId}/tasks`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ title: 'Leftover Task' })
        .expect(201);

      // Simulate crash right after marking project deleting: true.
      await Project.updateOne({ _id: projectId }, { $set: { deleting: true } });

      const createDuringDelete = await request(app)
        .post(`/api/projects/${projectId}/tasks`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ title: 'Blocked Task' })
        .expect(409);
      expect(createDuringDelete.body.error.code).toBe('PROJECT_DELETING');

      // Retrying DELETE completes cleanup.
      await request(app)
        .delete(`/api/projects/${projectId}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(204);

      expect(await Project.findById(projectId)).toBeNull();
      expect(await Task.countDocuments({ projectId })).toBe(0);

      // Subsequent DELETE returns 404.
      await request(app)
        .delete(`/api/projects/${projectId}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(404);
    });

    it('never leaves orphaned tasks when createTask races with deleteProject', async () => {
      const { projectId, adminToken } = await setupProject();

      const results = await Promise.all([
        request(app)
          .delete(`/api/projects/${projectId}`)
          .set('Authorization', `Bearer ${adminToken}`),
        request(app)
          .post(`/api/projects/${projectId}/tasks`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ title: 'Racing Task 1' }),
        request(app)
          .post(`/api/projects/${projectId}/tasks`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ title: 'Racing Task 2' }),
      ]);

      expect(results[0].status).toBe(204);
      expect(await Project.findById(projectId)).toBeNull();
      expect(await Task.countDocuments({ projectId })).toBe(0);
    });

    it('never leaves dangling dependsOn references when updateTask races with deleteTask', async () => {
      const { projectId, adminToken } = await setupProject();

      const targetId = (
        await request(app)
          .post(`/api/projects/${projectId}/tasks`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ title: 'Target' })
          .expect(201)
      ).body.task.id as string;
      const otherId = (
        await request(app)
          .post(`/api/projects/${projectId}/tasks`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ title: 'Other' })
          .expect(201)
      ).body.task.id as string;

      const [delRes, addDepRes] = await Promise.all([
        request(app)
          .delete(`/api/tasks/${targetId}`)
          .set('Authorization', `Bearer ${adminToken}`),
        request(app)
          .patch(`/api/tasks/${otherId}`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ dependsOn: [targetId] }),
      ]);

      expect([204, 409]).toContain(delRes.status);
      expect([200, 400]).toContain(addDepRes.status);

      const targetExists = Boolean(await Task.findById(targetId).lean());
      const otherDoc = await Task.findById(otherId).lean();
      if (!targetExists) {
        expect(otherDoc?.dependsOn.map((d) => d.toString()) ?? []).not.toContain(targetId);
      }
    });
  });

  describe('P1 — Auth cookies, CSRF, concurrency, rate limiting & leases', () => {
    it('allows only one winner when two refresh requests reuse the same cookie concurrently', async () => {
      const { adminCookie } = await setupProject();

      const [r1, r2] = await Promise.all([
        request(app).post('/api/auth/refresh').set('Cookie', adminCookie),
        request(app).post('/api/auth/refresh').set('Cookie', adminCookie),
      ]);

      expect([r1.status, r2.status].sort()).toEqual([200, 401]);
    });

    it('rejects expired refresh cookies and cross-site CSRF origins', async () => {
      const { adminToken, adminCookie } = await setupProject();

      const expiredRefresh = jwt.sign(
        { sub: '507f1f77bcf86cd799439011', email: 'exp@test.local', role: 'MEMBER', type: 'refresh' },
        process.env.JWT_REFRESH_SECRET as string,
        { expiresIn: -10 }
      );
      const expRes = await request(app)
        .post('/api/auth/refresh')
        .set('Cookie', `${REFRESH_COOKIE_NAME}=${expiredRefresh}`)
        .expect(401);
      expect(expRes.body.error.code).toBe('REFRESH_TOKEN_EXPIRED');
      const clearedOnExp = expRes.headers['set-cookie'];
      const clearedList = Array.isArray(clearedOnExp) ? clearedOnExp : clearedOnExp ? [clearedOnExp] : [];
      expect(clearedList.some((c) => c.startsWith(`${REFRESH_COOKIE_NAME}=;`))).toBe(true);

      const badOrigin = await request(app)
        .post('/api/auth/refresh')
        .set('Cookie', adminCookie)
        .set('Origin', 'https://evil.example.com')
        .expect(403);
      expect(badOrigin.body.error.code).toBe('CSRF_ORIGIN_REJECTED');

      const crossSite = await request(app)
        .post('/api/auth/logout')
        .set('Authorization', `Bearer ${adminToken}`)
        .set('Cookie', adminCookie)
        .set('Sec-Fetch-Site', 'cross-site')
        .expect(403);
      expect(crossSite.body.error.code).toBe('CSRF_ORIGIN_REJECTED');

      const badReferer = await request(app)
        .post('/api/auth/refresh')
        .set('Cookie', adminCookie)
        .set('Referer', 'https://evil.example.com/phish')
        .expect(403);
      expect(badReferer.body.error.code).toBe('CSRF_ORIGIN_REJECTED');
      expect(badReferer.body.error.message).toBe('Request referer origin is not permitted');

      const malformedReferer = await request(app)
        .post('/api/auth/refresh')
        .set('Cookie', adminCookie)
        .set('Referer', 'not-a-valid-url')
        .expect(403);
      expect(malformedReferer.body.error.code).toBe('CSRF_ORIGIN_REJECTED');
      expect(malformedReferer.body.error.message).toBe('Malformed referer header');

      // Trimmed uppercase allowed origin still passes while array Sec-Fetch-Site cross-site is rejected.
      const mixedCaseOrigin = await request(app)
        .post('/api/auth/refresh')
        .set('Cookie', adminCookie)
        .set('Origin', 'HTTP://LOCALHOST:5173/')
        .expect(200);
      expect(mixedCaseOrigin.body.accessToken).toBeTruthy();

      const hs512Token = jwt.sign(
        { sub: '507f1f77bcf86cd799439011', email: 'alg@test.local', role: 'MEMBER', type: 'access' },
        process.env.JWT_ACCESS_SECRET as string,
        { algorithm: 'HS512', expiresIn: '5m' }
      );
      expect(() => verifyAccessToken(hs512Token)).toThrow(/Invalid access token/i);

      expect(() => toObjectId('hello-world!', 'taskId')).toThrow(/Invalid taskId/);
    });

    it('replaces unsafe X-Request-Id values and returns EMAIL_ALREADY_EXISTS on concurrent duplicate signup', async () => {
      const reqIdRes = await request(app)
        .get('/health/live')
        .set('X-Request-Id', 'bad id with spaces')
        .expect(200);
      expect(reqIdRes.headers['x-request-id']).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
      );

      const [r1, r2] = await Promise.all([
        request(app)
          .post('/api/auth/register')
          .send({ name: 'Race User', email: 'race-dup@test.local', password: 'Password123!' }),
        request(app)
          .post('/api/auth/register')
          .send({ name: 'Race User', email: 'race-dup@test.local', password: 'Password123!' }),
      ]);
      expect([r1.status, r2.status].sort()).toEqual([201, 409]);
      const conflict = r1.status === 409 ? r1 : r2;
      expect(conflict.body.error.code).toBe('EMAIL_ALREADY_EXISTS');
      expect(conflict.body.error.details).toBeUndefined();
    });

    it('returns 409 GRAPH_LOCK_EXPIRED when deleteProject loses its lock while project still exists', async () => {
      const { projectId } = await setupProject();
      const me = await User.findOne({ email: 'admin@test.local' }).lean();
      const ownerId = me!._id.toString();

      const originalFindOneAndUpdate = Project.findOneAndUpdate.bind(Project);
      let calls = 0;
      const spy = vi.spyOn(Project, 'findOneAndUpdate').mockImplementation(
        ((...args: Parameters<typeof originalFindOneAndUpdate>) => {
          calls += 1;
          if (calls === 2) {
            // Simulate lock expiring/stolen before the deleting: true write runs.
            return Promise.resolve(null);
          }
          return originalFindOneAndUpdate(...args);
        }) as unknown as typeof Project.findOneAndUpdate
      );
      try {
        await expect(projectService.deleteProject(projectId, ownerId)).rejects.toMatchObject({
          statusCode: 409,
          code: 'GRAPH_LOCK_EXPIRED',
        });
      } finally {
        spy.mockRestore();
      }
      expect(await Project.exists({ _id: projectId })).toBeTruthy();
    });

    it('preserves Error.code in structured logs and compensates orphaned createTask when lock is lost', async () => {
      const prevLevel = env.LOG_LEVEL;
      const errSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      try {
        env.LOG_LEVEL = 'error';
        const mongoErr = Object.assign(new Error('Duplicate key error'), { code: 11000 });
        logger.error('test_mongo_error', { error: mongoErr });
        expect(errSpy).toHaveBeenCalledTimes(1);
        const rawLine = errSpy.mock.calls[0]?.[0] as string;
        const parsed = JSON.parse(rawLine) as { error: { name: string; message: string; code?: number; stack?: string } };
        expect(parsed.error.code).toBe(11000);
        expect(parsed.error.stack).toBeUndefined();
      } finally {
        errSpy.mockRestore();
        env.LOG_LEVEL = prevLevel;
      }

      const { projectId } = await setupProject();
      const me = await User.findOne({ email: 'admin@test.local' }).lean();
      const ownerId = me!._id.toString();

      // Simulate graph lock being stolen right as Task.create executes.
      const originalCreate = Task.create.bind(Task);
      const createSpy = vi.spyOn(Task, 'create').mockImplementationOnce(
        (async (...args: Parameters<typeof originalCreate>) => {
          const doc = await originalCreate(...args);
          await Project.updateOne({ _id: projectId }, { $set: { graphLock: { token: 'stolen', expiresAt: new Date(Date.now() + 10_000) } } });
          return doc;
        }) as unknown as typeof Task.create
      );
      try {
        await expect(
          taskService.createTask(projectId, ownerId, {
            title: 'Orphan Attempt',
            description: '',
            priority: 5,
            maxAttempts: 3,
            dependsOn: [],
          })
        ).rejects.toMatchObject({ statusCode: 409, code: 'GRAPH_LOCK_EXPIRED' });
      } finally {
        createSpy.mockRestore();
      }
      expect(await Task.countDocuments({ projectId, title: 'Orphan Attempt' })).toBe(0);

      // Clear stolen lock, then simulate lock lost right before deleteProject's final Project.deleteOne.
      await Project.updateOne({ _id: projectId }, { $set: { graphLock: null, deleting: false } });
      const deleteSpy = vi.spyOn(Project, 'deleteOne').mockResolvedValueOnce({
        acknowledged: true,
        deletedCount: 0,
      });
      try {
        await expect(projectService.deleteProject(projectId, ownerId)).rejects.toMatchObject({
          statusCode: 409,
          code: 'GRAPH_LOCK_EXPIRED',
        });
      } finally {
        deleteSpy.mockRestore();
      }
      expect(await Project.exists({ _id: projectId })).toBeTruthy();
    });

    it('prevents stale workers from completing after expiry or reclaim and caps logs at 200', async () => {
      const { projectId, adminToken, workerToken, workerId } = await setupProject();

      const taskId = (
        await request(app)
          .post(`/api/projects/${projectId}/tasks`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ title: 'Stale Guard Job', maxAttempts: 3 })
          .expect(201)
      ).body.task.id as string;

      await request(app)
        .post(`/api/projects/${projectId}/jobs/claim`)
        .set('Authorization', `Bearer ${workerToken}`)
        .send({ workerId: 'worker-old' })
        .expect(200);

      // Expire lease and verify old worker cannot complete it.
      await Task.updateOne(
        { _id: taskId },
        {
          $set: { leaseExpiresAt: new Date(Date.now() - 2_000) },
          $push: {
            executionLogs: {
              $each: Array.from({ length: 205 }, (_, i) => ({
                timestamp: new Date(),
                level: 'INFO' as const,
                message: `log-${i}`,
              })),
            },
          },
        }
      );

      const expiredComplete = await request(app)
        .post(`/api/tasks/${taskId}/complete`)
        .set('Authorization', `Bearer ${workerToken}`)
        .send({ workerId: 'worker-old' })
        .expect(409);
      expect(expiredComplete.body.error.code).toBe('LEASE_EXPIRED');

      // New worker reclaims -> log array gets bounded back to 200.
      const reclaim = await request(app)
        .post(`/api/projects/${projectId}/jobs/claim`)
        .set('Authorization', `Bearer ${workerToken}`)
        .send({ workerId: 'worker-new' })
        .expect(200);
      expect(reclaim.body.task.executionLogs.length).toBeLessThanOrEqual(200);
      expect(reclaim.body.task.workerId).toBe('worker-new');
      expect(reclaim.body.task.claimedBy).toBe(workerId);

      // Old worker cannot overwrite new worker's running task.
      await request(app)
        .post(`/api/tasks/${taskId}/fail`)
        .set('Authorization', `Bearer ${workerToken}`)
        .send({ workerId: 'worker-old' })
        .expect(409);

      const persisted = await Task.findById(taskId).lean();
      expect(persisted?.status).toBe('RUNNING');
      expect(persisted?.workerId).toBe('worker-new');
      expect(persisted?.attempts).toBe(2);
    });

    it('throttles requests with 429 RATE_LIMITED and resets after window', async () => {
      const miniApp = express();
      miniApp.use(createRateLimiter({ name: 'unit_test', windowMs: 120, max: 2 }));
      miniApp.get('/ping', (_req, res) => res.json({ ok: true }));
      miniApp.use(errorHandler);

      await request(miniApp).get('/ping').expect(200);
      await request(miniApp).get('/ping').expect(200);
      const blocked = await request(miniApp).get('/ping').expect(429);
      expect(blocked.body.error.code).toBe('RATE_LIMITED');
      expect(blocked.headers['retry-after']).toBeTruthy();

      await new Promise((resolve) => setTimeout(resolve, 150));
      await request(miniApp).get('/ping').expect(200);
    });

    it('bounds rate-limiter bucket map size, preserves throttled buckets, and groups IPv6 /64 prefixes', async () => {
      const miniApp = express();
      miniApp.set('trust proxy', true);
      miniApp.use(createRateLimiter({ name: 'cap_test', windowMs: 2_000, max: 1, maxEntries: 2 }));
      miniApp.get('/ping', (_req, res) => res.json({ ok: true }));
      miniApp.use(errorHandler);

      // Fill map with 1 unthrottled bucket (10.0.0.1) and 1 throttled bucket (10.0.0.2).
      await request(miniApp).get('/ping').set('X-Forwarded-For', '10.0.0.1').expect(200);
      await request(miniApp).get('/ping').set('X-Forwarded-For', '10.0.0.2').expect(200);
      await request(miniApp).get('/ping').set('X-Forwarded-For', '10.0.0.2').expect(429);

      // Third IP evicts the unthrottled entry (10.0.0.1) while keeping 10.0.0.2 blocked.
      await request(miniApp).get('/ping').set('X-Forwarded-For', '10.0.0.3').expect(200);
      await request(miniApp).get('/ping').set('X-Forwarded-For', '10.0.0.2').expect(429);

      // Throttle 10.0.0.3 as well; now all entries are throttled so unknown IPs fail closed.
      await request(miniApp).get('/ping').set('X-Forwarded-For', '10.0.0.3').expect(429);
      await request(miniApp).get('/ping').set('X-Forwarded-For', '10.0.0.4').expect(429);
      await request(miniApp).get('/ping').set('X-Forwarded-For', '10.0.0.2').expect(429);

      // Separate limiter verifies IPv6 /64 prefix grouping across rotating interface IDs.
      const v6App = express();
      v6App.set('trust proxy', true);
      v6App.use(createRateLimiter({ name: 'v6_test', windowMs: 2_000, max: 1, maxEntries: 10 }));
      v6App.get('/ping', (_req, res) => res.json({ ok: true }));
      v6App.use(errorHandler);

      await request(v6App).get('/ping').set('X-Forwarded-For', '2001:db8:1:2::1').expect(200);
      await request(v6App).get('/ping').set('X-Forwarded-For', '2001:db8:1:2::ffff').expect(429);
      await request(v6App).get('/ping').set('X-Forwarded-For', '2001:db8:1:3::1').expect(200);
    });

    it('rejects removing project owner even when userId uses uppercase hex ObjectId', async () => {
      const { projectId, adminToken } = await setupProject();
      const meRes = await request(app)
        .get('/api/auth/me')
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);
      const ownerId = meRes.body.user.id as string;
      const upperOwnerId = ownerId.toUpperCase();

      const res = await request(app)
        .delete(`/api/projects/${projectId}/members/${upperOwnerId}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(400);
      expect(res.body.error.code).toBe('CANNOT_REMOVE_OWNER');

      // Owner retains access and membership.
      await request(app)
        .get(`/api/projects/${projectId}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);
    });

    it('does not clear refresh cookie on REFRESH_TOKEN_REVOKED but clears invalid tokens', async () => {
      const regRes = await request(app)
        .post('/api/auth/register')
        .send({ name: 'Cookie Race', email: 'cookierace@test.local', password: 'Password123!' })
        .expect(201);
      const cookie = (regRes.headers['set-cookie'] as unknown as string[])[0] ?? '';
      const cookiePair = cookie.split(';')[0] ?? '';

      // First rotation succeeds.
      await request(app).post('/api/auth/refresh').set('Cookie', cookiePair).expect(200);

      // Concurrent/replayed old token returns 401 REFRESH_TOKEN_REVOKED without wiping the cookie.
      const revokedRes = await request(app)
        .post('/api/auth/refresh')
        .set('Cookie', cookiePair)
        .expect(401);
      expect(revokedRes.body.error.code).toBe('REFRESH_TOKEN_REVOKED');
      expect(revokedRes.headers['set-cookie']).toBeUndefined();

      // Malformed refresh token IS definitively invalid, so the cookie is cleared.
      const invalidRes = await request(app)
        .post('/api/auth/refresh')
        .set('Cookie', 'taskforge_refresh=not-a-valid-jwt')
        .expect(401);
      expect(invalidRes.body.error.code).toBe('INVALID_REFRESH_TOKEN');
      const clearedCookies = (invalidRes.headers['set-cookie'] as unknown as string[]) ?? [];
      expect(clearedCookies.some((c) => c.startsWith('taskforge_refresh=;') && c.includes('Expires='))).toBe(true);
    });

    it('rejects missing-worker sentinel collision, null-to-named mismatch, and deleted task completion', async () => {
      const { projectId, adminToken } = await setupProject();
      const meRes = await request(app)
        .get('/api/auth/me')
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);
      const userId = meRes.body.user.id as string;

      // Sentinel collision: claimed with literal '__MISSING_WORKER_ID__', completed with omitted workerId.
      const sentinelTaskId = (
        await request(app)
          .post(`/api/projects/${projectId}/tasks`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ title: 'Sentinel Job' })
          .expect(201)
      ).body.task.id as string;
      await request(app)
        .post(`/api/projects/${projectId}/jobs/claim`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ workerId: '__MISSING_WORKER_ID__' })
        .expect(200);

      const sentinelErr = await request(app)
        .post(`/api/tasks/${sentinelTaskId}/complete`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({})
        .expect(409);
      expect(sentinelErr.body.error.code).toBe('LEASE_NOT_OWNED');

      // Complete legitimately so next claim grabs the next job.
      await request(app)
        .post(`/api/tasks/${sentinelTaskId}/complete`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ workerId: '__MISSING_WORKER_ID__' })
        .expect(200);

      // Claimed without workerId (null); impostor passing workerId must be rejected.
      const nullWorkerTaskId = (
        await request(app)
          .post(`/api/projects/${projectId}/tasks`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ title: 'Null Worker Job' })
          .expect(201)
      ).body.task.id as string;
      await request(app)
        .post(`/api/projects/${projectId}/jobs/claim`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({})
        .expect(200);

      const mismatchErr = await request(app)
        .post(`/api/tasks/${nullWorkerTaskId}/complete`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ workerId: 'impostor-worker' })
        .expect(409);
      expect(mismatchErr.body.error.code).toBe('LEASE_NOT_OWNED');

      // Deleting the task between initial read and atomic update must return 404, not 409.
      const originalFindOneAndUpdate = Task.findOneAndUpdate.bind(Task);
      const deleteSpy = vi.spyOn(Task, 'findOneAndUpdate').mockImplementationOnce(
        ((...args: Parameters<typeof originalFindOneAndUpdate>) => {
          const thenable = (async () => {
            await Task.deleteOne({ _id: nullWorkerTaskId });
            return originalFindOneAndUpdate(...args);
          })();
          return thenable;
        }) as unknown as typeof Task.findOneAndUpdate
      );
      try {
        await expect(
          taskService.completeTask(nullWorkerTaskId, userId, { message: 'race delete' })
        ).rejects.toMatchObject({ statusCode: 404, code: 'TASK_NOT_FOUND' });
      } finally {
        deleteSpy.mockRestore();
      }
    });

    it('returns 409 TASK_STATE_CHANGED when maxAttempts changes twice during failTask', async () => {
      const { projectId, adminToken } = await setupProject();
      const taskId = (
        await request(app)
          .post(`/api/projects/${projectId}/tasks`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ title: 'Thrashing MaxAttempts', maxAttempts: 4 })
          .expect(201)
      ).body.task.id as string;

      const claimRes = await request(app)
        .post(`/api/projects/${projectId}/jobs/claim`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ workerId: 'w-thrash' })
        .expect(200);
      const claimerId = claimRes.body.task.claimedBy as string;

      const originalFindOneAndUpdate = Task.findOneAndUpdate.bind(Task);
      let callCount = 0;
      const spy = vi.spyOn(Task, 'findOneAndUpdate').mockImplementation(
        ((...args: Parameters<typeof originalFindOneAndUpdate>) => {
          callCount += 1;
          const nextMax = callCount === 1 ? 3 : 2;
          const thenable = (async () => {
            await Task.updateOne({ _id: taskId }, { $set: { maxAttempts: nextMax } });
            return originalFindOneAndUpdate(...args);
          })();
          return thenable;
        }) as unknown as typeof Task.findOneAndUpdate
      );

      try {
        await expect(
          taskService.failTask(taskId, claimerId, { workerId: 'w-thrash', message: 'boom' })
        ).rejects.toMatchObject({ statusCode: 409, code: 'TASK_STATE_CHANGED' });
      } finally {
        spy.mockRestore();
      }
    });

    it('returns identical 401 INVALID_CREDENTIALS for unknown email login attempts', async () => {
      const res = await request(app)
        .post('/api/auth/login')
        .send({ email: 'missing-user@example.com', password: 'WrongPassword123!' })
        .expect(401);
      expect(res.body.error.code).toBe('INVALID_CREDENTIALS');
      expect(res.body.error.message).toBe('Invalid email or password');
    });

    it('never re-queues a task past maxAttempts when maxAttempts shrinks during failTask', async () => {
      const { projectId, adminToken } = await setupProject();
      const taskId = (
        await request(app)
          .post(`/api/projects/${projectId}/tasks`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ title: 'Shrinking Limit Job', maxAttempts: 3 })
          .expect(201)
      ).body.task.id as string;

      const claimRes = await request(app)
        .post(`/api/projects/${projectId}/jobs/claim`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ workerId: 'w-limit' })
        .expect(200);
      const claimerId = claimRes.body.task.claimedBy as string;

      // Simulate a concurrent PATCH lowering maxAttempts between failTask's read and atomic update.
      const originalFindOneAndUpdate = Task.findOneAndUpdate.bind(Task);
      const spy = vi.spyOn(Task, 'findOneAndUpdate').mockImplementationOnce(
        ((...args: Parameters<typeof originalFindOneAndUpdate>) => {
          const thenable = (async () => {
            await Task.updateOne({ _id: taskId }, { $set: { maxAttempts: 1 } });
            return originalFindOneAndUpdate(...args);
          })();
          return thenable;
        }) as unknown as typeof Task.findOneAndUpdate
      );

      try {
        const result = await taskService.failTask(taskId, claimerId, {
          workerId: 'w-limit',
          message: 'boom',
        });
        expect(result.requeued).toBe(false);
        expect(result.task.status).toBe('FAILED');
      } finally {
        spy.mockRestore();
      }

      const persisted = await Task.findById(taskId).lean();
      expect(persisted?.status).toBe('FAILED');
      expect(persisted?.attempts).toBe(1);
      expect(persisted?.maxAttempts).toBe(1);
    });

    it('keeps buildDagView deterministic on diamond and priority ties', async () => {
      const { projectId, adminToken } = await setupProject();
      const root = (
        await request(app)
          .post(`/api/projects/${projectId}/tasks`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ title: 'Root', priority: 5 })
          .expect(201)
      ).body.task.id as string;
      const low = (
        await request(app)
          .post(`/api/projects/${projectId}/tasks`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ title: 'Low', priority: 2, dependsOn: [root] })
          .expect(201)
      ).body.task.id as string;
      const high = (
        await request(app)
          .post(`/api/projects/${projectId}/tasks`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ title: 'High', priority: 9, dependsOn: [root] })
          .expect(201)
      ).body.task.id as string;
      const leaf = (
        await request(app)
          .post(`/api/projects/${projectId}/tasks`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ title: 'Leaf', priority: 5, dependsOn: [low, high] })
          .expect(201)
      ).body.task.id as string;

      const docs = await Task.find({ projectId }).sort({ priority: -1, createdAt: 1 });
      const dag = buildDagView(docs);
      expect(dag.topologicalOrder).toEqual([root, high, low, leaf]);
      expect(dag.layers).toEqual([[root], [high, low], [leaf]]);

      // Identical priority and createdAt must still produce deterministic _id order.
      const sameTime = new Date('2026-12-29T00:00:00.000Z');
      const [tieA, tieB] = await Promise.all([
        Task.create({ projectId, title: 'Tie A', status: 'READY', priority: 5, createdAt: sameTime, updatedAt: sameTime }),
        Task.create({ projectId, title: 'Tie B', status: 'READY', priority: 5, createdAt: sameTime, updatedAt: sameTime }),
      ]);
      const expectedTie = [tieA._id.toString(), tieB._id.toString()].sort((a, b) => a.localeCompare(b));
      expect(buildDagView([tieB, tieA]).topologicalOrder).toEqual(expectedTie);
      expect(buildDagView([tieA, tieB]).topologicalOrder).toEqual(expectedTie);
    });
  });

  describe('P1 — Graph limits & iterative DFS safety', () => {
    it('enforces MAX_DEPS_PER_TASK, MAX_GRAPH_DEPTH without recursion, and MAX_TASKS_PER_PROJECT', async () => {
      // Excessive dependencies rejected.
      const baseRefs = Array.from({ length: MAX_DEPS_PER_TASK + 1 }, () => ({
        id: new mongoose.Types.ObjectId().toString(),
        dependsOn: [],
        status: 'COMPLETED' as const,
      }));
      expect(() =>
        validateDependencies(
          baseRefs,
          'new',
          baseRefs.map((r) => r.id)
        )
      ).toThrow(/cannot have more than/);

      // Deep chain beyond MAX_GRAPH_DEPTH rejected iteratively without stack overflow.
      const chainIds = Array.from({ length: MAX_GRAPH_DEPTH + 2 }, (_, i) => `node-${i}`);
      const chainRefs = chainIds.map((id, idx) => ({
        id,
        dependsOn: idx === 0 ? [] : [chainIds[idx - 1] as string],
        status: 'PENDING' as const,
      }));
      expect(() => validateDependencies(chainRefs, 'tail', [chainIds[chainIds.length - 1] as string])).toThrow(
        /maximum allowed depth/
      );

      // MAX_TASKS_PER_PROJECT enforced server-side.
      const { projectId, adminToken } = await setupProject();
      const projectOid = new mongoose.Types.ObjectId(projectId);
      await Task.insertMany(
        Array.from({ length: MAX_TASKS_PER_PROJECT }, (_, i) => ({
          projectId: projectOid,
          title: `Task ${i}`,
          status: 'READY',
          priority: 5,
          dependsOn: [],
          attempts: 0,
          maxAttempts: 3,
          needsUnlock: false,
          executionLogs: [],
        }))
      );

      const overflowRes = await request(app)
        .post(`/api/projects/${projectId}/tasks`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ title: 'Task 501' })
        .expect(400);
      expect(overflowRes.body.error.code).toBe('GRAPH_LIMIT_EXCEEDED');
    });
  });
});
