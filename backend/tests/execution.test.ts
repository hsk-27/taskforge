import { spawn, type ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Express } from 'express';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { connectDatabase, disconnectDatabase } from '../src/config/db.js';
import { validateHandlerInput } from '../src/handlers/handlerRegistry.js';
import { reportBuildHandler } from '../src/handlers/reportBuild.handler.js';
import { resetAllRateLimiters } from '../src/middleware/rateLimit.middleware.js';
import { Project } from '../src/models/project.model.js';
import { Report } from '../src/models/report.model.js';
import { Task } from '../src/models/task.model.js';
import { User } from '../src/models/user.model.js';
import { WorkerRegistration } from '../src/models/worker.model.js';
import { stopEventStreams } from '../src/services/eventStream.service.js';
import { deleteProject } from '../src/services/project.service.js';
import { claimTaskAtomically } from '../src/services/taskClaim.service.js';
import { completeFencedTask, failFencedTask } from '../src/services/taskExecution.service.js';
import { replayFromFailedNode } from '../src/services/taskFailurePropagation.service.js';
import {
  appendFencedTaskLog,
  calculateRetryBackoffMs,
  renewTaskLease,
  updateTaskProgress,
} from '../src/services/taskLease.service.js';
import { runRecoverySweep } from '../src/services/taskRecovery.service.js';
import { toObjectId } from '../src/utils/objectId.js';
import { WorkerRuntime } from '../src/worker/workerRuntime.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WORKER_DIST = path.resolve(__dirname, '../dist/worker/index.js');

async function waitFor<T>(
  check: () => Promise<T | null | false>,
  timeoutMs = 15_000,
  intervalMs = 80
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const val = await check();
    if (val) {
      return val;
    }
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  throw new Error(`Timed out after ${timeoutMs}ms waiting for condition`);
}

function spawnWorkerProcess(
  mongoUri: string,
  workerId: string,
  extraEnv: Record<string, string> = {}
): ChildProcess {
  return spawn(process.execPath, [WORKER_DIST], {
    env: {
      ...process.env,
      NODE_ENV: 'test',
      MONGODB_URI: mongoUri,
      JWT_ACCESS_SECRET: crypto.randomBytes(32).toString('hex'),
      JWT_REFRESH_SECRET: crypto.randomBytes(32).toString('hex'),
      WORKER_ID: workerId,
      WORKER_CONCURRENCY: '2',
      WORKER_POLL_INTERVAL_MS: '100',
      WORKER_MAX_POLL_BACKOFF_MS: '250',
      WORKER_HEARTBEAT_INTERVAL_MS: '500',
      WORKER_RECOVERY_INTERVAL_MS: '500',
      RETRY_BASE_DELAY_MS: '100',
      RETRY_MAX_DELAY_MS: '300',
      RETRY_JITTER_MS: '50',
      LOG_LEVEL: 'error',
      ...extraEnv,
    },
    stdio: 'pipe',
  });
}

function stopChild(child: ChildProcess, signal: NodeJS.Signals = 'SIGTERM'): Promise<number | null> {
  return new Promise((resolve) => {
    if (child.exitCode !== null || child.signalCode !== null) {
      resolve(child.exitCode);
      return;
    }
    child.once('exit', (code) => resolve(code));
    child.kill(signal);
    setTimeout(() => {
      if (child.exitCode === null && child.signalCode === null) {
        child.kill('SIGKILL');
      }
      resolve(child.exitCode);
    }, 6000).unref();
  });
}

describe('TaskForge Execution Engine, Fencing, Recovery & Multi-Process Workers', () => {
  let app: Express;
  let memoryServer: MongoMemoryServer | null = null;
  let mongoUri = '';

  beforeAll(async () => {
    const envUri = process.env.TEST_MONGODB_URI;
    if (envUri) {
      mongoUri = envUri;
    } else {
      memoryServer = await MongoMemoryServer.create();
      mongoUri = memoryServer.getUri('taskforge_execution');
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
    await stopEventStreams();
    await disconnectDatabase();
    if (memoryServer) {
      await memoryServer.stop();
    }
  });

  async function createOwnerAndProject(
    name = 'Workflow Pipeline',
    email = 'owner@taskforge.local'
  ) {
    const reg = await request(app)
      .post('/api/auth/register')
      .send({ name: 'Owner', email, password: 'Password123!', role: 'MEMBER' })
      .expect(201);
    const token = (reg.body as { accessToken: string }).accessToken;
    const userId = (reg.body as { user: { id: string } }).user.id;
    const projRes = await request(app)
      .post('/api/projects')
      .set('Authorization', `Bearer ${token}`)
      .send({ name, description: 'test workflow project' })
      .expect(201);
    const projectId = (projRes.body as { project: { id: string } }).project.id;
    return { token, userId, projectId };
  }

  it('validates handler types, strict payloads, and blocks inputPayload on planning-only tasks', () => {
    expect(() => validateHandlerInput(null, { foo: 'bar' })).toThrow(/Planning-only/);
    expect(() => validateHandlerInput('unknown_handler', {})).toThrow(/not registered/);
    expect(() => validateHandlerInput('deterministic_step', { delayMs: -5 })).toThrow(/Invalid input/);
    expect(() => validateHandlerInput('deterministic_step', { unknownKey: true })).toThrow(
      /Invalid input/
    );
    expect(validateHandlerInput('deterministic_step', { label: 'ok' })).toEqual({
      label: 'ok',
      delayMs: 0,
      failOnAttempts: [],
    });
  });

  it('bounds exponential retry backoff deterministically with injected clock/random', () => {
    const opts = { baseDelayMs: 1000, maxDelayMs: 5000, jitterMs: 500, randomFn: () => 0.5 };
    expect(calculateRetryBackoffMs(1, opts)).toBe(1250);
    expect(calculateRetryBackoffMs(2, opts)).toBe(2250);
    expect(calculateRetryBackoffMs(3, opts)).toBe(4250);
    expect(calculateRetryBackoffMs(4, opts)).toBe(5000);
    expect(calculateRetryBackoffMs(10, opts)).toBe(5000);
  });

  it('persists strictly one Report document on duplicate build_report executions with the same executionId', async () => {
    const { projectId, token } = await createOwnerAndProject('Idempotent Report');
    const taskRes = await request(app)
      .post(`/api/projects/${projectId}/tasks`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        title: 'Build Report',
        handlerType: 'build_report',
        inputPayload: { reportTitle: 'Idempotent Summary' },
      })
      .expect(201);
    const taskId = (taskRes.body as { task: { id: string } }).task.id;

    const aggregateOutput = {
      title: 'Idempotent Summary',
      summary: '1 of 1 tasks completed (100%).',
      generatedAt: new Date().toISOString(),
      projectId,
      projectName: 'Idempotent Report',
      snapshot: {
        capturedAt: new Date().toISOString(),
        totalTasks: 1,
        projectDescription: 'test',
        note: null,
      },
      metrics: {
        projectId,
        projectName: 'Idempotent Report',
        calculatedAt: new Date().toISOString(),
        sourceSnapshotTaskId: taskId,
        totalTasks: 1,
        completedTasks: 1,
        failedTasks: 0,
        blockedTasks: 0,
        runningTasks: 0,
        readyTasks: 0,
        pendingTasks: 0,
        completionPercent: 100,
        totalAttempts: 1,
        averageAttempts: 1,
        priorityDistribution: { low: 0, medium: 1, high: 0, critical: 0 },
      },
      highlights: ['Completion rate: 100% (1/1)'],
      recommendations: ['No anomalies.'],
    };

    const makeCtx = () => ({
      taskId,
      projectId,
      executionId: 'exec-idempotent-001',
      workerId: 'worker-idem',
      attempt: 1,
      fencingGeneration: 1,
      input: { reportTitle: 'Idempotent Summary' },
      upstreamResults: [
        {
          taskId,
          title: 'Aggregate',
          handlerType: 'aggregate_report',
          executionId: 'agg-1',
          output: aggregateOutput,
        },
      ],
      signal: new AbortController().signal,
      reportProgress: async () => undefined,
      log: async () => undefined,
    });

    const [r1, r2] = await Promise.all([
      reportBuildHandler.execute(makeCtx()),
      reportBuildHandler.execute(makeCtx()),
    ]);
    expect(r1.reportId).toBe(r2.reportId);
    expect(await Report.countDocuments({ projectId: toObjectId(projectId, 'projectId') })).toBe(1);
  });

  it('enforces fencing tokens, rejects stale workers, and never revives an expired lease', async () => {
    const { token, projectId } = await createOwnerAndProject('Fencing Test');
    const createRes = await request(app)
      .post(`/api/projects/${projectId}/tasks`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        title: 'Fenced Job',
        handlerType: 'deterministic_step',
        inputPayload: { label: 'fenced', delayMs: 0 },
        maxAttempts: 3,
      })
      .expect(201);
    const taskId = (createRes.body as { task: { id: string } }).task.id;

    const t0 = new Date('2026-12-30T12:00:00.000Z');
    const claim1 = await claimTaskAtomically({
      workerId: 'worker-old',
      leaseDurationMs: 5000,
      executableOnly: true,
      now: t0,
    });
    expect(claim1).not.toBeNull();
    expect(claim1!.fencingGeneration).toBe(1);

    const ownership1 = {
      taskId,
      workerId: 'worker-old',
      leaseToken: claim1!.leaseToken,
      fencingGeneration: claim1!.fencingGeneration,
    };

    const tMid = new Date(t0.getTime() + 2000);
    expect(await renewTaskLease(ownership1, 5000, tMid)).not.toBeNull();

    const tExpired = new Date(t0.getTime() + 8000);
    expect(await renewTaskLease(ownership1, 5000, tExpired)).toBeNull();

    const claim2 = await claimTaskAtomically({
      workerId: 'worker-new',
      leaseDurationMs: 5000,
      executableOnly: true,
      now: tExpired,
    });
    expect(claim2).not.toBeNull();
    expect(claim2!.fencingGeneration).toBe(2);
    expect(claim2!.leaseToken).not.toBe(claim1!.leaseToken);

    expect(await updateTaskProgress(ownership1, 80, 'stale', tExpired)).toBe(false);
    expect(await appendFencedTaskLog(ownership1, 'WARN', 'stale log', tExpired)).toBe(false);
    await expect(
      completeFencedTask({ ownership: ownership1, outputResult: { stale: true }, now: tExpired })
    ).rejects.toMatchObject({ statusCode: 409, code: 'LEASE_FENCED' });
    await expect(
      failFencedTask({ ownership: ownership1, errorMessage: 'stale fail', now: tExpired })
    ).rejects.toMatchObject({ statusCode: 409, code: 'LEASE_FENCED' });

    const done = await completeFencedTask({
      ownership: {
        taskId,
        workerId: 'worker-new',
        leaseToken: claim2!.leaseToken,
        fencingGeneration: claim2!.fencingGeneration,
      },
      outputResult: { ok: true },
      now: tExpired,
    });
    expect(done.task.status).toBe('COMPLETED');
    expect(done.task.workerId).toBe('worker-new');
    expect(done.task.outputResult).toEqual({ ok: true });
  });

  it('renews lease heartbeats to keep long executions alive past initial leaseDurationMs', async () => {
    const { token, projectId } = await createOwnerAndProject('Heartbeat Extension');
    const createRes = await request(app)
      .post(`/api/projects/${projectId}/tasks`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        title: 'Long Step',
        handlerType: 'deterministic_step',
        inputPayload: { label: 'long', delayMs: 1200 },
        maxAttempts: 1,
      })
      .expect(201);
    const taskId = (createRes.body as { task: { id: string } }).task.id;

    const runtime = new WorkerRuntime({
      workerId: 'hb-worker',
      concurrency: 1,
      leaseDurationMs: 700,
      heartbeatIntervalMs: 200,
      pollIntervalMs: 50,
      maxPollBackoffMs: 100,
      recoveryIntervalMs: 200,
      enableChangeStream: false,
    });
    await runtime.start();
    try {
      await waitFor(async () => {
        const doc = await Task.findById(taskId).lean();
        return doc?.status === 'COMPLETED' ? doc : null;
      }, 10_000, 50);
    } finally {
      await runtime.stop();
    }

    const finished = await Task.findById(taskId).lean();
    expect(finished?.status).toBe('COMPLETED');
    expect(finished?.attempts).toBe(1);
    expect(finished?.fencingGeneration).toBe(1);
    expect(finished?.lastHeartbeatAt).not.toBeNull();
  });

  it('enforces WORKER_CONCURRENCY so a single runtime never holds more tasks than its limit', async () => {
    const { token, projectId } = await createOwnerAndProject('Concurrency Cap');
    for (let i = 1; i <= 4; i += 1) {
      await request(app)
        .post(`/api/projects/${projectId}/tasks`)
        .set('Authorization', `Bearer ${token}`)
        .send({
          title: `Cap Task ${i}`,
          handlerType: 'deterministic_step',
          inputPayload: { label: `cap-${i}`, delayMs: 250 },
        })
        .expect(201);
    }

    const runtime = new WorkerRuntime({
      workerId: 'cap-worker',
      concurrency: 1,
      pollIntervalMs: 40,
      maxPollBackoffMs: 80,
      enableChangeStream: false,
    });
    let maxObservedActive = 0;
    await runtime.start();
    try {
      await waitFor(async () => {
        maxObservedActive = Math.max(maxObservedActive, runtime.getActiveCount());
        const doneCount = await Task.countDocuments({ projectId, status: 'COMPLETED' });
        return doneCount === 4 ? true : null;
      }, 15_000, 25);
    } finally {
      await runtime.stop();
    }

    expect(maxObservedActive).toBeLessThanOrEqual(1);
  });

  it('respects nextRunAt backoff and handles concurrent claim-vs-deleteProject races safely', async () => {
    const { token, userId, projectId } = await createOwnerAndProject('Backoff & Delete');
    const createRes = await request(app)
      .post(`/api/projects/${projectId}/tasks`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        title: 'Retryable Job',
        handlerType: 'deterministic_step',
        inputPayload: { label: 'retry' },
        maxAttempts: 2,
      })
      .expect(201);
    const taskId = (createRes.body as { task: { id: string } }).task.id;

    const t0 = new Date('2026-12-30T12:00:00.000Z');
    const claim = await claimTaskAtomically({
      workerId: 'w1',
      leaseDurationMs: 5000,
      executableOnly: true,
      now: t0,
    });
    expect(claim).not.toBeNull();

    const failed = await failFencedTask({
      ownership: {
        taskId,
        workerId: 'w1',
        leaseToken: claim!.leaseToken,
        fencingGeneration: claim!.fencingGeneration,
      },
      errorMessage: 'temporary outage',
      baseDelayMs: 5000,
      maxDelayMs: 5000,
      jitterMs: 0,
      now: t0,
    });
    expect(failed.requeued).toBe(true);

    expect(
      await claimTaskAtomically({
        workerId: 'w2',
        executableOnly: true,
        now: new Date(t0.getTime() + 2000),
      })
    ).toBeNull();

    // Concurrent race between claiming READY tasks and deleting the project.
    const futureNow = new Date(t0.getTime() + 10_000);
    const [claimResults] = await Promise.all([
      Promise.all([
        claimTaskAtomically({ workerId: 'racer-1', executableOnly: true, now: futureNow }),
        claimTaskAtomically({ workerId: 'racer-2', executableOnly: true, now: futureNow }),
        claimTaskAtomically({ workerId: 'racer-3', executableOnly: true, now: futureNow }),
      ]),
      deleteProject(projectId, userId),
    ]);

    expect(await Project.exists({ _id: projectId })).toBeNull();
    expect(await Task.countDocuments({ projectId })).toBe(0);
    // At most one racer could have won strictly prior to deletion marking.
    expect(claimResults.filter((c) => c !== null).length).toBeLessThanOrEqual(1);
  });

  it('propagates terminal failure as BLOCKED, preserves independent branch, and replays subgraph cleanly', async () => {
    const { token, userId, projectId } = await createOwnerAndProject('Blocking & Replay');

    const root = (
      await request(app)
        .post(`/api/projects/${projectId}/tasks`)
        .set('Authorization', `Bearer ${token}`)
        .send({ title: 'Root', handlerType: 'deterministic_step', inputPayload: { label: 'root' } })
        .expect(201)
    ).body.task;

    const healthyBranch = (
      await request(app)
        .post(`/api/projects/${projectId}/tasks`)
        .set('Authorization', `Bearer ${token}`)
        .send({
          title: 'Healthy Branch',
          handlerType: 'deterministic_step',
          inputPayload: { label: 'healthy' },
          dependsOn: [root.id],
        })
        .expect(201)
    ).body.task;

    const failingBranch = (
      await request(app)
        .post(`/api/projects/${projectId}/tasks`)
        .set('Authorization', `Bearer ${token}`)
        .send({
          title: 'Failing Branch',
          handlerType: 'deterministic_step',
          inputPayload: { label: 'bad', failOnAttempts: [1] },
          maxAttempts: 1,
          dependsOn: [root.id],
        })
        .expect(201)
    ).body.task;

    const downstream = (
      await request(app)
        .post(`/api/projects/${projectId}/tasks`)
        .set('Authorization', `Bearer ${token}`)
        .send({
          title: 'Downstream After Bad',
          handlerType: 'deterministic_step',
          inputPayload: { label: 'down' },
          dependsOn: [failingBranch.id],
        })
        .expect(201)
    ).body.task;

    const runtime = new WorkerRuntime({
      workerId: 'test-runtime',
      concurrency: 2,
      pollIntervalMs: 50,
      maxPollBackoffMs: 100,
      enableChangeStream: false,
    });
    await runtime.start();
    try {
      await waitFor(async () => {
        const [f, d, h] = await Promise.all([
          Task.findById(failingBranch.id).lean(),
          Task.findById(downstream.id).lean(),
          Task.findById(healthyBranch.id).lean(),
        ]);
        return f?.status === 'FAILED' && d?.status === 'BLOCKED' && h?.status === 'COMPLETED';
      });
    } finally {
      await runtime.stop();
    }

    const rootDocBeforeReplay = await Task.findById(root.id).lean();
    const healthyDocBeforeReplay = await Task.findById(healthyBranch.id).lean();
    expect(rootDocBeforeReplay?.status).toBe('COMPLETED');
    expect(healthyDocBeforeReplay?.status).toBe('COMPLETED');

    await request(app)
      .patch(`/api/tasks/${failingBranch.id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ inputPayload: { label: 'fixed', failOnAttempts: [] } })
      .expect(200);

    const replay = await replayFromFailedNode(failingBranch.id, userId);
    expect(replay.replayedTasks.map((t) => t.id).sort()).toEqual(
      [failingBranch.id, downstream.id].sort()
    );

    const runtime2 = new WorkerRuntime({
      workerId: 'test-runtime-2',
      concurrency: 2,
      pollIntervalMs: 50,
      maxPollBackoffMs: 100,
      enableChangeStream: false,
    });
    await runtime2.start();
    try {
      await waitFor(async () => {
        const [f, d] = await Promise.all([
          Task.findById(failingBranch.id).lean(),
          Task.findById(downstream.id).lean(),
        ]);
        return f?.status === 'COMPLETED' && d?.status === 'COMPLETED';
      });
    } finally {
      await runtime2.stop();
    }

    const rootAfter = await Task.findById(root.id).lean();
    const healthyAfter = await Task.findById(healthyBranch.id).lean();
    const failingAfter = await Task.findById(failingBranch.id).lean();
    expect(rootAfter?.executionId).toBe(rootDocBeforeReplay?.executionId);
    expect(healthyAfter?.executionId).toBe(healthyDocBeforeReplay?.executionId);
    expect(failingAfter?.fencingGeneration).toBe(2);
    expect(failingAfter?.executionHistory.map((h) => h.status)).toEqual([
      'FAILED',
      'REPLAYED',
      'COMPLETED',
    ]);
  });

  it('recovers expired leases, needsPropagation markers, and stale workers idempotently', async () => {
    const { token, projectId } = await createOwnerAndProject('Recovery Sweep');
    const t0 = new Date('2026-12-30T12:00:00.000Z');
    const taskRes = await request(app)
      .post(`/api/projects/${projectId}/tasks`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        title: 'Exhausted Running Task',
        handlerType: 'deterministic_step',
        inputPayload: { label: 'exhausted' },
        maxAttempts: 1,
      })
      .expect(201);
    const parentId = (taskRes.body as { task: { id: string } }).task.id;

    const childRes = await request(app)
      .post(`/api/projects/${projectId}/tasks`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        title: 'Child Task',
        handlerType: 'deterministic_step',
        inputPayload: { label: 'child' },
        dependsOn: [parentId],
      })
      .expect(201);
    const childId = (childRes.body as { task: { id: string } }).task.id;

    // Simulate a crash right after marking a separate task FAILED with needsPropagation: true.
    const crashRoot = await Task.create({
      projectId: toObjectId(projectId, 'projectId'),
      title: 'Crash Failed Root',
      status: 'FAILED',
      priority: 5,
      dependsOn: [],
      attempts: 1,
      maxAttempts: 1,
      needsPropagation: true,
    });
    const crashChild = await Task.create({
      projectId: toObjectId(projectId, 'projectId'),
      title: 'Crash Dependent',
      status: 'PENDING',
      priority: 5,
      dependsOn: [crashRoot._id],
      attempts: 0,
      maxAttempts: 1,
    });

    await claimTaskAtomically({ workerId: 'dead-worker', leaseDurationMs: 1000, now: t0 });
    await WorkerRegistration.create({
      workerId: 'dead-worker',
      status: 'ONLINE',
      hostname: 'host-a',
      pid: 999,
      concurrency: 1,
      activeCount: 1,
      activeTaskIds: [],
      activeProjectIds: [],
      completedCount: 0,
      failedCount: 0,
      startedAt: t0,
      lastHeartbeatAt: t0,
      stoppedAt: null,
      expiresAt: new Date(t0.getTime() + 60_000),
    });

    const sweep1 = await runRecoverySweep({
      now: new Date(t0.getTime() + 30_000),
      workerStaleMs: 10_000,
    });
    expect(sweep1.failedCount).toBe(1);
    expect(sweep1.blockedCount).toBe(2);
    expect(sweep1.staleWorkersMarkedOffline).toBe(1);

    expect((await Task.findById(childId).lean())?.status).toBe('BLOCKED');
    expect((await Task.findById(crashChild._id).lean())?.status).toBe('BLOCKED');
    expect((await Task.findById(crashRoot._id).lean())?.needsPropagation).toBe(false);
    expect((await WorkerRegistration.findOne({ workerId: 'dead-worker' }).lean())?.status).toBe(
      'OFFLINE'
    );

    const sweep2 = await runRecoverySweep({
      now: new Date(t0.getTime() + 31_000),
      workerStaleMs: 10_000,
    });
    expect(sweep2).toEqual({
      requeuedCount: 0,
      failedCount: 0,
      unlockedCount: 0,
      blockedCount: 0,
      staleWorkersMarkedOffline: 0,
    });
  });

  it('cooperatively releases an active lease on graceful shutdown and marks worker OFFLINE', async () => {
    const { token, projectId } = await createOwnerAndProject('Graceful Shutdown');
    const taskRes = await request(app)
      .post(`/api/projects/${projectId}/tasks`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        title: 'Long Interruptible Job',
        handlerType: 'deterministic_step',
        inputPayload: { label: 'interrupt', delayMs: 12_000 },
        maxAttempts: 2,
      })
      .expect(201);
    const taskId = (taskRes.body as { task: { id: string } }).task.id;

    if (process.platform === 'win32') {
      // Windows does not deliver POSIX SIGTERM handlers to child processes via child.kill().
      // Verify graceful shutdown directly on WorkerRuntime here; Linux CI/Docker exercises OS SIGTERM.
      const runtime = new WorkerRuntime({
        workerId: 'graceful-worker',
        concurrency: 1,
        leaseDurationMs: 15_000,
        heartbeatIntervalMs: 500,
        pollIntervalMs: 80,
        maxPollBackoffMs: 160,
        shutdownGraceMs: 5000,
        enableChangeStream: false,
      });
      await runtime.start();
      await waitFor(async () => {
        const doc = await Task.findById(taskId).lean();
        return doc?.status === 'RUNNING' && doc.workerId === 'graceful-worker' ? doc : null;
      }, 12_000, 80);

      await runtime.stop();

      const released = await Task.findById(taskId).lean();
      expect(released?.status).toBe('READY');
      expect(released?.workerId).toBeNull();
      expect(released?.executionHistory.some((h) => h.status === 'CANCELLED')).toBe(true);

      const reg = await WorkerRegistration.findOne({ workerId: 'graceful-worker' }).lean();
      expect(reg?.status).toBe('OFFLINE');
      return;
    }

    const worker = spawnWorkerProcess(mongoUri, 'sigterm-worker', {
      DEFAULT_LEASE_DURATION_MS: '15000',
      SHUTDOWN_GRACE_MS: '5000',
    });
    try {
      await waitFor(async () => {
        const doc = await Task.findById(taskId).lean();
        return doc?.status === 'RUNNING' && doc.workerId === 'sigterm-worker' ? doc : null;
      }, 12_000, 80);

      const exitCode = await stopChild(worker, 'SIGTERM');
      expect(exitCode).toBe(0);

      const released = await Task.findById(taskId).lean();
      expect(released?.status).toBe('READY');
      expect(released?.workerId).toBeNull();
      expect(released?.executionHistory.some((h) => h.status === 'CANCELLED')).toBe(true);

      const reg = await WorkerRegistration.findOne({ workerId: 'sigterm-worker' }).lean();
      expect(reg?.status).toBe('OFFLINE');
    } finally {
      await stopChild(worker, 'SIGKILL');
    }
  }, 25_000);

  it('recovers and completes a task after forced SIGKILL worker crash and lease expiry', async () => {
    const { token, projectId } = await createOwnerAndProject('Crash Recovery');
    const taskRes = await request(app)
      .post(`/api/projects/${projectId}/tasks`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        title: 'Crash Survivor',
        handlerType: 'deterministic_step',
        inputPayload: { label: 'survivor', delayMs: 1000 },
        maxAttempts: 3,
      })
      .expect(201);
    const taskId = (taskRes.body as { task: { id: string } }).task.id;

    const doomed = spawnWorkerProcess(mongoUri, 'sigkill-worker', {
      DEFAULT_LEASE_DURATION_MS: '2500',
      WORKER_HEARTBEAT_INTERVAL_MS: '1200',
    });
    let survivor: ChildProcess | null = null;
    try {
      await waitFor(async () => {
        const doc = await Task.findById(taskId).lean();
        return doc?.status === 'RUNNING' && doc.workerId === 'sigkill-worker' ? doc : null;
      }, 12_000, 60);

      // Force-kill without graceful release.
      await stopChild(doomed, 'SIGKILL');
      expect((await Task.findById(taskId).lean())?.status).toBe('RUNNING');

      // Spawn a replacement worker which recovers/reclaims the expired lease and finishes the task.
      survivor = spawnWorkerProcess(mongoUri, 'recovery-worker', {
        DEFAULT_LEASE_DURATION_MS: '10000',
        WORKER_RECOVERY_INTERVAL_MS: '500',
        RETRY_BASE_DELAY_MS: '100',
        RETRY_MAX_DELAY_MS: '200',
        RETRY_JITTER_MS: '20',
      });

      const done = await waitFor(async () => {
        const doc = await Task.findById(taskId).lean();
        return doc?.status === 'COMPLETED' ? doc : null;
      }, 15_000, 120);

      expect(done.workerId).toBe('recovery-worker');
      expect(done.fencingGeneration).toBeGreaterThanOrEqual(2);
      expect(done.attempts).toBeGreaterThanOrEqual(2);
    } finally {
      await stopChild(doomed, 'SIGKILL');
      if (survivor) {
        await stopChild(survivor, 'SIGTERM');
      }
    }
  }, 30_000);

  it('enforces project-level authorization (403) and streams connected SSE frame to authorized members', async () => {
    const ownerA = await createOwnerAndProject('Project A', 'owner-a@taskforge.local');
    const ownerB = await createOwnerAndProject('Project B', 'owner-b@taskforge.local');

    // Non-member attempting to subscribe to Project A events is rejected with 403.
    await request(app)
      .get(`/api/projects/${ownerA.projectId}/events`)
      .set('Authorization', `Bearer ${ownerB.token}`)
      .expect(403);

    // Authorized member receives 200 text/event-stream and an initial `connected` event.
    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    if (!addr || typeof addr === 'string') {
      throw new Error('Unexpected server address');
    }
    try {
      const { statusCode, contentType, bodyChunk } = await new Promise<{
        statusCode: number;
        contentType: string;
        bodyChunk: string;
      }>((resolve, reject) => {
        const req = http.request(
          {
            hostname: '127.0.0.1',
            port: addr.port,
            path: `/api/projects/${ownerA.projectId}/events`,
            method: 'GET',
            headers: {
              Authorization: `Bearer ${ownerA.token}`,
              Accept: 'text/event-stream',
            },
          },
          (res) => {
            let chunk = '';
            res.setEncoding('utf8');
            res.on('data', (d: string) => {
              chunk += d;
              if (chunk.includes('event: connected')) {
                res.destroy();
                resolve({
                  statusCode: res.statusCode ?? 0,
                  contentType: String(res.headers['content-type'] ?? ''),
                  bodyChunk: chunk,
                });
              }
            });
            res.on('error', reject);
          }
        );
        req.on('error', reject);
        req.setTimeout(5000, () => {
          req.destroy(new Error('SSE stream timed out'));
        });
        req.end();
      });

      expect(statusCode).toBe(200);
      expect(contentType).toContain('text/event-stream');
      expect(bodyChunk).toContain('event: connected');
      expect(bodyChunk).toContain(ownerA.projectId);
    } finally {
      await stopEventStreams();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('executes the full report pipeline across 2 real OS worker processes and skips planning-only tasks', async () => {
    const { token, projectId } = await createOwnerAndProject('Multi-Process Report Pipeline');

    const snap = (
      await request(app)
        .post(`/api/projects/${projectId}/tasks`)
        .set('Authorization', `Bearer ${token}`)
        .send({
          title: 'Snapshot',
          handlerType: 'project_snapshot',
          inputPayload: { includeCompletedOnly: false, note: 'multi-process run' },
        })
        .expect(201)
    ).body.task;

    const metrics = (
      await request(app)
        .post(`/api/projects/${projectId}/tasks`)
        .set('Authorization', `Bearer ${token}`)
        .send({
          title: 'Metrics',
          handlerType: 'calculate_metrics',
          inputPayload: { includePriorityBreakdown: true },
          dependsOn: [snap.id],
        })
        .expect(201)
    ).body.task;

    const aggregate = (
      await request(app)
        .post(`/api/projects/${projectId}/tasks`)
        .set('Authorization', `Bearer ${token}`)
        .send({
          title: 'Aggregate',
          handlerType: 'aggregate_report',
          inputPayload: { includeRecommendations: true },
          dependsOn: [snap.id, metrics.id],
        })
        .expect(201)
    ).body.task;

    const build = (
      await request(app)
        .post(`/api/projects/${projectId}/tasks`)
        .set('Authorization', `Bearer ${token}`)
        .send({
          title: 'Build Report',
          handlerType: 'build_report',
          inputPayload: { reportTitle: 'Multi-Process Health Report' },
          dependsOn: [aggregate.id],
        })
        .expect(201)
    ).body.task;

    const planningOnly = (
      await request(app)
        .post(`/api/projects/${projectId}/tasks`)
        .set('Authorization', `Bearer ${token}`)
        .send({ title: 'Planning Sign-Off' })
        .expect(201)
    ).body.task;

    const w1 = spawnWorkerProcess(mongoUri, 'os-worker-1');
    const w2 = spawnWorkerProcess(mongoUri, 'os-worker-2');

    try {
      await waitFor(
        async () => {
          const reports = await Report.find({ projectId }).lean();
          return reports.length === 1 ? reports[0] : null;
        },
        20_000,
        150
      );

      const registered = await WorkerRegistration.find({
        workerId: { $in: ['os-worker-1', 'os-worker-2'] },
      }).lean();
      expect(registered).toHaveLength(2);
      expect((await Task.findById(planningOnly.id).lean())?.status).toBe('READY');
      expect((await Task.findById(build.id).lean())?.status).toBe('COMPLETED');

      const reportsRes = await request(app)
        .get(`/api/projects/${projectId}/reports`)
        .set('Authorization', `Bearer ${token}`)
        .expect(200);
      expect(reportsRes.body.reports).toHaveLength(1);
      expect(reportsRes.body.reports[0].title).toBe('Multi-Process Health Report');
    } finally {
      await Promise.all([stopChild(w1, 'SIGTERM'), stopChild(w2, 'SIGTERM')]);
    }
  }, 30_000);
});
