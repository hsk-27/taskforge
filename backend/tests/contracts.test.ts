import type { Express, Router } from 'express';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createApp } from '../src/app.js';
import { connectDatabase, disconnectDatabase } from '../src/config/db.js';
import { openApiSpec } from '../src/config/swagger.js';
import { resetAllRateLimiters } from '../src/middleware/rateLimit.middleware.js';
import { Project } from '../src/models/project.model.js';
import { Report } from '../src/models/report.model.js';
import { Task } from '../src/models/task.model.js';
import { User } from '../src/models/user.model.js';
import { WorkerRegistration } from '../src/models/worker.model.js';
import { authRouter } from '../src/routes/auth.routes.js';
import { projectRouter } from '../src/routes/project.routes.js';
import { taskRouter } from '../src/routes/task.routes.js';
import { listProjectsForUser } from '../src/services/project.service.js';

const roleSchema = z.enum(['ADMIN', 'MEMBER', 'WORKER']);
const statusSchema = z.enum(['PENDING', 'READY', 'RUNNING', 'COMPLETED', 'FAILED', 'BLOCKED']);
const isoDateSchema = z.string().refine((val) => !Number.isNaN(Date.parse(val)), 'Invalid ISO date');

const errorSchema = z
  .object({
    error: z
      .object({
        code: z.string().min(1),
        message: z.string().min(1),
        details: z.unknown().optional(),
      })
      .strict(),
  })
  .strict();

const userSchema = z
  .object({
    id: z.string().min(1),
    name: z.string().min(1),
    email: z.string().email(),
    role: roleSchema,
    createdAt: isoDateSchema,
  })
  .strict();

const statusCountsSchema = z
  .object({
    PENDING: z.number().int().min(0),
    READY: z.number().int().min(0),
    RUNNING: z.number().int().min(0),
    COMPLETED: z.number().int().min(0),
    FAILED: z.number().int().min(0),
    BLOCKED: z.number().int().min(0),
  })
  .strict();

const projectSummarySchema = z
  .object({
    id: z.string().min(1),
    name: z.string().min(1),
    description: z.string(),
    ownerId: z.string().min(1),
    memberCount: z.number().int().min(1),
    currentUserRole: roleSchema,
    statusCounts: statusCountsSchema,
    createdAt: isoDateSchema,
    updatedAt: isoDateSchema,
  })
  .strict();

const projectDetailSchema = z
  .object({
    id: z.string().min(1),
    name: z.string().min(1),
    description: z.string(),
    ownerId: z.string().min(1),
    currentUserRole: roleSchema,
    members: z.array(
      z
        .object({
          userId: z.string().min(1),
          name: z.string().min(1),
          email: z.string(),
          role: roleSchema,
        })
        .strict()
    ),
    statusCounts: statusCountsSchema,
    createdAt: isoDateSchema,
    updatedAt: isoDateSchema,
  })
  .strict();

const executionHistorySchema = z
  .object({
    executionId: z.string().min(1),
    attempt: z.number().int().min(0),
    fencingGeneration: z.number().int().min(0),
    workerId: z.string().nullable(),
    status: z.enum(['COMPLETED', 'FAILED', 'CANCELLED', 'LEASE_EXPIRED', 'REPLAYED']),
    startedAt: isoDateSchema.nullable(),
    finishedAt: isoDateSchema,
    durationMs: z.number().int().min(0).nullable(),
    errorMessage: z.string().optional(),
  })
  .strict();

// `.strict()` guarantees internal fields like `leaseToken` are NEVER leaked in API responses.
const taskSchema = z
  .object({
    id: z.string().min(1),
    projectId: z.string().min(1),
    title: z.string().min(1),
    description: z.string(),
    status: statusSchema,
    priority: z.number().int().min(1).max(10),
    dependsOn: z.array(z.string()),
    handlerType: z.string().nullable(),
    inputPayload: z.record(z.unknown()).nullable(),
    outputResult: z.unknown().nullable(),
    claimedBy: z.string().nullable(),
    workerId: z.string().nullable(),
    executionId: z.string().nullable(),
    fencingGeneration: z.number().int().min(0),
    leaseExpiresAt: isoDateSchema.nullable(),
    startedAt: isoDateSchema.nullable(),
    completedAt: isoDateSchema.nullable(),
    failedAt: isoDateSchema.nullable(),
    lastHeartbeatAt: isoDateSchema.nullable(),
    nextRunAt: isoDateSchema.nullable(),
    failureReason: z.string().nullable(),
    blockedByTaskId: z.string().nullable(),
    blockedReason: z.string().nullable(),
    progress: z.number().int().min(0).max(100),
    progressMessage: z.string().nullable(),
    attempts: z.number().int().min(0),
    maxAttempts: z.number().int().min(1).max(10),
    executionLogs: z.array(
      z
        .object({
          timestamp: isoDateSchema,
          level: z.enum(['INFO', 'WARN', 'ERROR']),
          message: z.string(),
        })
        .strict()
    ),
    executionHistory: z.array(executionHistorySchema),
    createdAt: isoDateSchema,
    updatedAt: isoDateSchema,
  })
  .strict();

const dagSchema = z
  .object({
    nodes: z.array(
      z
        .object({
          id: z.string().min(1),
          title: z.string().min(1),
          description: z.string(),
          status: statusSchema,
          priority: z.number().int().min(1).max(10),
          layer: z.number().int().min(0),
          dependsOn: z.array(z.string()),
          handlerType: z.string().nullable(),
          attempts: z.number().int().min(0),
          maxAttempts: z.number().int().min(1).max(10),
          claimedBy: z.string().nullable(),
          workerId: z.string().nullable(),
          leaseExpiresAt: isoDateSchema.nullable(),
          lastHeartbeatAt: isoDateSchema.nullable(),
          startedAt: isoDateSchema.nullable(),
          completedAt: isoDateSchema.nullable(),
          failedAt: isoDateSchema.nullable(),
          nextRunAt: isoDateSchema.nullable(),
          fencingGeneration: z.number().int().min(0),
          progress: z.number().int().min(0).max(100),
          progressMessage: z.string().nullable(),
          failureReason: z.string().nullable(),
          blockedByTaskId: z.string().nullable(),
          blockedReason: z.string().nullable(),
        })
        .strict()
    ),
    edges: z.array(z.object({ from: z.string(), to: z.string() }).strict()),
    topologicalOrder: z.array(z.string()),
    layers: z.array(z.array(z.string())),
  })
  .strict();

interface ExpressRouteLayer {
  route?: {
    path: string;
    methods: Record<string, boolean>;
  };
}

function collectRouterEndpoints(router: Router, prefix: string): string[] {
  const endpoints: string[] = [];
  const stack = (router as unknown as { stack: ExpressRouteLayer[] }).stack;
  for (const layer of stack) {
    if (!layer.route) {
      continue;
    }
    const rawPath = layer.route.path === '/' ? '' : layer.route.path;
    const normalizedPath = `${prefix}${rawPath}`.replace(/:([A-Za-z0-9_]+)/g, '{$1}');
    for (const [method, enabled] of Object.entries(layer.route.methods)) {
      if (enabled) {
        endpoints.push(`${method.toUpperCase()} ${normalizedPath || '/'}`);
      }
    }
  }
  return endpoints;
}

describe('TaskForge API & OpenAPI Contract Suite', () => {
  let app: Express;
  let memoryServer: MongoMemoryServer | null = null;

  beforeAll(async () => {
    let mongoUri = process.env.TEST_MONGODB_URI;
    if (!mongoUri) {
      memoryServer = await MongoMemoryServer.create();
      mongoUri = memoryServer.getUri('taskforge_contracts');
      process.env.MONGODB_URI = mongoUri;
    }
    await connectDatabase(mongoUri);
    app = createApp();
  });

  beforeEach(async () => {
    resetAllRateLimiters();
    await Promise.all([
      Task.deleteMany({}),
      Project.deleteMany({}),
      User.deleteMany({}),
      Report.deleteMany({}),
      WorkerRegistration.deleteMany({}),
    ]);
  });

  afterAll(async () => {
    await disconnectDatabase();
    if (memoryServer) {
      await memoryServer.stop();
    }
  });

  it('keeps OpenAPI paths and HTTP methods in exact sync with Express routes', () => {
    const appStack = (
      app as unknown as {
        router: {
          stack: Array<ExpressRouteLayer & { name?: string; handle?: unknown }>;
        };
      }
    ).router.stack;
    const appEndpoints: string[] = [];
    const mountedRouters: unknown[] = [];
    for (const layer of appStack) {
      if (layer.name === 'router') {
        mountedRouters.push(layer.handle);
        continue;
      }
      if (!layer.route || layer.route.path === '/api/docs.json') {
        continue;
      }
      for (const [method, enabled] of Object.entries(layer.route.methods)) {
        if (enabled) {
          appEndpoints.push(`${method.toUpperCase()} ${layer.route.path}`);
        }
      }
    }

    expect(new Set(mountedRouters)).toEqual(new Set([authRouter, projectRouter, taskRouter]));

    const registered = new Set<string>([
      ...appEndpoints,
      ...collectRouterEndpoints(authRouter, '/api/auth'),
      ...collectRouterEndpoints(projectRouter, '/api/projects'),
      ...collectRouterEndpoints(taskRouter, '/api/tasks'),
    ]);

    const documented = new Set<string>();
    for (const [routePath, methods] of Object.entries(openApiSpec.paths)) {
      for (const method of Object.keys(methods)) {
        documented.add(`${method.toUpperCase()} ${routePath}`);
      }
    }

    const missingFromOpenApi = Array.from(registered).filter((e) => !documented.has(e)).sort();
    const staleInOpenApi = Array.from(documented).filter((e) => !registered.has(e)).sort();

    expect(missingFromOpenApi).toEqual([]);
    expect(staleInOpenApi).toEqual([]);

    for (const [schemaName, rawSchema] of Object.entries(openApiSpec.components.schemas)) {
      const schema = rawSchema as {
        required?: readonly string[];
        properties: Record<string, unknown>;
      };
      const propKeys = Object.keys(schema.properties).sort();
      expect(schema.required, `OpenAPI schema ${schemaName} missing required[]`).toBeDefined();
      const allowedOptional = schemaName === 'ExecutionHistoryEntry' ? ['errorMessage'] : [];
      const expectedReq = propKeys.filter((k) => !allowedOptional.includes(k));
      expect([...(schema.required ?? [])].sort()).toEqual(expectedReq);
    }

    const requiredResponsePaths = [
      '/api/projects/{projectId}/dag/reconcile',
      '/api/projects/{projectId}/jobs/claim',
      '/api/projects/{projectId}/jobs/recover',
      '/api/tasks/{taskId}/complete',
      '/api/tasks/{taskId}/fail',
      '/api/tasks/{taskId}/replay',
    ] as const;
    for (const routePath of requiredResponsePaths) {
      const postOp = openApiSpec.paths[routePath].post as {
        responses: Record<
          string,
          { content?: Record<string, { schema?: { required?: readonly string[] } }> }
        >;
      };
      expect(
        postOp.responses['200']?.content?.['application/json']?.schema?.required?.length,
        `Missing 200 response schema on POST ${routePath}`
      ).toBeGreaterThan(0);
    }
  });

  it('returns strict frontend-matching payloads and hides internal fields across core flows', async () => {
    const liveRes = await request(app).get('/health/live').expect(200);
    z.object({
      status: z.literal('ok'),
      uptimeSeconds: z.number().int().min(0),
      timestamp: isoDateSchema,
    })
      .strict()
      .parse(liveRes.body);

    const readyRes = await request(app).get('/health/ready').expect(200);
    z.object({
      status: z.literal('ok'),
      database: z.literal('connected'),
      uptimeSeconds: z.number().int().min(0),
      timestamp: isoDateSchema,
    })
      .strict()
      .parse(readyRes.body);

    const legacyHealthRes = await request(app).get('/health').expect(200);
    z.object({
      status: z.literal('ok'),
      database: z.literal('connected'),
      uptimeSeconds: z.number().int().min(0),
      timestamp: isoDateSchema,
    })
      .strict()
      .parse(legacyHealthRes.body);

    const registerRes = await request(app)
      .post('/api/auth/register')
      .send({
        name: 'Contract Tester',
        email: 'contract@test.local',
        password: 'Password123!',
        role: 'MEMBER',
      })
      .expect(201);
    z.object({ accessToken: z.string().min(1), user: userSchema })
      .strict()
      .parse(registerRes.body);

    await request(app)
      .post('/api/auth/register')
      .send({
        name: 'Colleague Worker',
        email: 'colleague@test.local',
        password: 'Password123!',
        role: 'WORKER',
      })
      .expect(201);

    const loginRes = await request(app)
      .post('/api/auth/login')
      .send({ email: 'contract@test.local', password: 'Password123!' })
      .expect(200);
    z.object({ accessToken: z.string().min(1), user: userSchema }).strict().parse(loginRes.body);
    const loginCookie =
      ((loginRes.headers['set-cookie'] as unknown as string[])[0] ?? '').split(';')[0] ?? '';

    const refreshRes = await request(app)
      .post('/api/auth/refresh')
      .set('Cookie', loginCookie)
      .expect(200);
    const refreshedAuth = z
      .object({ accessToken: z.string().min(1), user: userSchema })
      .strict()
      .parse(refreshRes.body);

    const handlersRes = await request(app)
      .get('/api/handlers')
      .set('Authorization', `Bearer ${refreshedAuth.accessToken}`)
      .expect(200);
    z.object({
      handlers: z.array(
        z
          .object({
            type: z.string().min(1),
            label: z.string().min(1),
            description: z.string().min(1),
            defaultInput: z.record(z.unknown()),
          })
          .strict()
      ),
    })
      .strict()
      .parse(handlersRes.body);

    const meRes = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${refreshedAuth.accessToken}`)
      .expect(200);
    z.object({ user: userSchema }).strict().parse(meRes.body);

    const createProjRes = await request(app)
      .post('/api/projects')
      .set('Authorization', `Bearer ${refreshedAuth.accessToken}`)
      .send({ name: 'Contract Pipeline', description: 'Schema check' })
      .expect(201);
    const project = z
      .object({ project: projectDetailSchema })
      .strict()
      .parse(createProjRes.body).project;

    const getProjRes = await request(app)
      .get(`/api/projects/${project.id}`)
      .set('Authorization', `Bearer ${refreshedAuth.accessToken}`)
      .expect(200);
    z.object({ project: projectDetailSchema }).strict().parse(getProjRes.body);

    const workersRes = await request(app)
      .get(`/api/projects/${project.id}/workers`)
      .set('Authorization', `Bearer ${refreshedAuth.accessToken}`)
      .expect(200);
    z.object({
      workers: z.array(z.record(z.unknown())),
      queueHealth: z
        .object({
          pending: z.number().int().min(0),
          readyExecutable: z.number().int().min(0),
          readyPlanningOnly: z.number().int().min(0),
          retryWaiting: z.number().int().min(0),
          running: z.number().int().min(0),
          expiredLeases: z.number().int().min(0),
          completed: z.number().int().min(0),
          failed: z.number().int().min(0),
          blocked: z.number().int().min(0),
        })
        .strict(),
      workerStaleMs: z.number().int().positive(),
    })
      .strict()
      .parse(workersRes.body);

    const reportsRes = await request(app)
      .get(`/api/projects/${project.id}/reports`)
      .set('Authorization', `Bearer ${refreshedAuth.accessToken}`)
      .expect(200);
    z.object({ reports: z.array(z.record(z.unknown())) }).strict().parse(reportsRes.body);

    // SSE rejects missing token AND query-param tokens.
    await request(app).get(`/api/projects/${project.id}/events`).expect(401);
    await request(app)
      .get(`/api/projects/${project.id}/events?token=${refreshedAuth.accessToken}`)
      .expect(401);

    const patchProjRes = await request(app)
      .patch(`/api/projects/${project.id}`)
      .set('Authorization', `Bearer ${refreshedAuth.accessToken}`)
      .send({ description: 'Updated schema check' })
      .expect(200);
    z.object({ project: projectDetailSchema }).strict().parse(patchProjRes.body);

    const addMemberRes = await request(app)
      .post(`/api/projects/${project.id}/members`)
      .set('Authorization', `Bearer ${refreshedAuth.accessToken}`)
      .send({ email: 'colleague@test.local', role: 'WORKER' })
      .expect(200);
    const projectWithMember = z
      .object({ project: projectDetailSchema })
      .strict()
      .parse(addMemberRes.body).project;
    const addedMember = projectWithMember.members.find((m) => m.email === 'colleague@test.local');
    expect(addedMember).toBeDefined();

    const removeMemberRes = await request(app)
      .delete(`/api/projects/${project.id}/members/${addedMember!.userId}`)
      .set('Authorization', `Bearer ${refreshedAuth.accessToken}`)
      .expect(200);
    z.object({ project: projectDetailSchema }).strict().parse(removeMemberRes.body);

    const listProjRes = await request(app)
      .get('/api/projects')
      .set('Authorization', `Bearer ${refreshedAuth.accessToken}`)
      .expect(200);
    z.object({ projects: z.array(projectSummarySchema) }).strict().parse(listProjRes.body);

    const createTaskRes = await request(app)
      .post(`/api/projects/${project.id}/tasks`)
      .set('Authorization', `Bearer ${refreshedAuth.accessToken}`)
      .send({ title: 'First Stage', priority: 8, maxAttempts: 2 })
      .expect(201);
    const task = z.object({ task: taskSchema }).strict().parse(createTaskRes.body).task;

    const childTaskRes = await request(app)
      .post(`/api/projects/${project.id}/tasks`)
      .set('Authorization', `Bearer ${refreshedAuth.accessToken}`)
      .send({ title: 'Second Stage', priority: 5, maxAttempts: 1, dependsOn: [task.id] })
      .expect(201);
    const childTask = z.object({ task: taskSchema }).strict().parse(childTaskRes.body).task;

    const getTaskRes = await request(app)
      .get(`/api/tasks/${task.id}`)
      .set('Authorization', `Bearer ${refreshedAuth.accessToken}`)
      .expect(200);
    z.object({ task: taskSchema }).strict().parse(getTaskRes.body);

    const patchTaskRes = await request(app)
      .patch(`/api/tasks/${task.id}`)
      .set('Authorization', `Bearer ${refreshedAuth.accessToken}`)
      .send({ description: 'Edited stage' })
      .expect(200);
    z.object({ task: taskSchema }).strict().parse(patchTaskRes.body);

    const listTasksRes = await request(app)
      .get(`/api/projects/${project.id}/tasks`)
      .set('Authorization', `Bearer ${refreshedAuth.accessToken}`)
      .expect(200);
    z.object({ tasks: z.array(taskSchema) }).strict().parse(listTasksRes.body);

    const dagRes = await request(app)
      .get(`/api/projects/${project.id}/dag`)
      .set('Authorization', `Bearer ${refreshedAuth.accessToken}`)
      .expect(200);
    dagSchema.parse(dagRes.body);

    const reconcileRes = await request(app)
      .post(`/api/projects/${project.id}/dag/reconcile`)
      .set('Authorization', `Bearer ${refreshedAuth.accessToken}`)
      .expect(200);
    z.object({
      unlockedTasks: z.array(taskSchema),
      blockedTasks: z.array(taskSchema),
    })
      .strict()
      .parse(reconcileRes.body);

    const claimRes = await request(app)
      .post(`/api/projects/${project.id}/jobs/claim`)
      .set('Authorization', `Bearer ${refreshedAuth.accessToken}`)
      .send({ workerId: 'contract-worker' })
      .expect(200);
    z.object({ task: taskSchema }).strict().parse(claimRes.body);
    expect('leaseToken' in (claimRes.body as { task: Record<string, unknown> }).task).toBe(false);

    const failRes = await request(app)
      .post(`/api/tasks/${task.id}/fail`)
      .set('Authorization', `Bearer ${refreshedAuth.accessToken}`)
      .send({ workerId: 'contract-worker', message: 'Transient error' })
      .expect(200);
    z.object({
      task: taskSchema,
      requeued: z.boolean(),
      blockedTasks: z.array(taskSchema),
    })
      .strict()
      .parse(failRes.body);

    await request(app)
      .post(`/api/projects/${project.id}/jobs/claim`)
      .set('Authorization', `Bearer ${refreshedAuth.accessToken}`)
      .send({ workerId: 'contract-worker' })
      .expect(200);

    const completeRes = await request(app)
      .post(`/api/tasks/${task.id}/complete`)
      .set('Authorization', `Bearer ${refreshedAuth.accessToken}`)
      .send({ workerId: 'contract-worker', message: 'Done' })
      .expect(200);
    const completedPayload = z
      .object({ task: taskSchema, unlockedTasks: z.array(taskSchema) })
      .strict()
      .parse(completeRes.body);
    expect(completedPayload.unlockedTasks.map((t) => t.id)).toEqual([childTask.id]);

    // Exhaust child task, verify replay contract resets it to READY.
    await request(app)
      .post(`/api/projects/${project.id}/jobs/claim`)
      .set('Authorization', `Bearer ${refreshedAuth.accessToken}`)
      .send({ workerId: 'contract-worker' })
      .expect(200);
    await request(app)
      .post(`/api/tasks/${childTask.id}/fail`)
      .set('Authorization', `Bearer ${refreshedAuth.accessToken}`)
      .send({ workerId: 'contract-worker', message: 'Fatal error' })
      .expect(200);
    const replayRes = await request(app)
      .post(`/api/tasks/${childTask.id}/replay`)
      .set('Authorization', `Bearer ${refreshedAuth.accessToken}`)
      .expect(200);
    z.object({
      replayedTasks: z.array(taskSchema),
      unlockedTasks: z.array(taskSchema),
    })
      .strict()
      .parse(replayRes.body);

    const deleteTaskRes = await request(app)
      .delete(`/api/tasks/${childTask.id}`)
      .set('Authorization', `Bearer ${refreshedAuth.accessToken}`)
      .expect(204);
    expect(deleteTaskRes.body).toEqual({});

    const emptyClaimRes = await request(app)
      .post(`/api/projects/${project.id}/jobs/claim`)
      .set('Authorization', `Bearer ${refreshedAuth.accessToken}`)
      .send({ workerId: 'contract-worker' })
      .expect(204);
    expect(emptyClaimRes.text).toBe('');

    const recoverRes = await request(app)
      .post(`/api/projects/${project.id}/jobs/recover`)
      .set('Authorization', `Bearer ${refreshedAuth.accessToken}`)
      .expect(200);
    z.object({
      requeuedCount: z.number().int().min(0),
      failedCount: z.number().int().min(0),
      unlockedCount: z.number().int().min(0),
      blockedCount: z.number().int().min(0),
      staleWorkersMarkedOffline: z.number().int().min(0),
    })
      .strict()
      .parse(recoverRes.body);

    await request(app)
      .delete(`/api/projects/${project.id}`)
      .set('Authorization', `Bearer ${refreshedAuth.accessToken}`)
      .expect(204);

    await request(app)
      .post('/api/auth/logout')
      .set('Authorization', `Bearer ${refreshedAuth.accessToken}`)
      .set('Cookie', loginCookie)
      .expect(204);

    const notFoundRes = await request(app).get('/api/does-not-exist').expect(404);
    errorSchema.parse(notFoundRes.body);

    const unauthorizedRes = await request(app).get('/api/projects').expect(401);
    errorSchema.parse(unauthorizedRes.body);
  });

  it('throws loudly instead of silently defaulting role on membership invariant drift', async () => {
    const userId = new mongoose.Types.ObjectId();
    const originalFind = Project.find.bind(Project);
    const fakeSort = async () => [
      {
        _id: new mongoose.Types.ObjectId(),
        name: 'Corrupt Project',
        description: '',
        ownerId: userId,
        members: [],
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    ];
    let capturedQuery: Record<string, unknown> | undefined;
    Project.find = ((query: Record<string, unknown>) => {
      capturedQuery = query;
      return { sort: fakeSort };
    }) as unknown as typeof Project.find;
    try {
      await expect(listProjectsForUser(userId.toString())).rejects.toMatchObject({
        statusCode: 500,
        code: 'MEMBERSHIP_INVARIANT_VIOLATION',
      });
      expect(capturedQuery).toEqual({
        'members.userId': userId,
        deleting: { $ne: true },
      });
    } finally {
      Project.find = originalFind;
    }
  });
});
