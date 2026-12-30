import type { Types } from 'mongoose';
import { env } from '../config/env.js';
import { Task } from '../models/task.model.js';
import { WorkerRegistration } from '../models/worker.model.js';
import { buildExecutionLogPush, reconcileProjectReadiness } from './dag.service.js';
import { propagateTerminalFailures } from './taskFailurePropagation.service.js';
import {
  buildExecutionHistoryEntry,
  buildExecutionHistoryPush,
  calculateRetryBackoffMs,
} from './taskLease.service.js';

const RECOVERY_BATCH_SIZE = 50;

export interface RecoverySummary {
  requeuedCount: number;
  failedCount: number;
  unlockedCount: number;
  blockedCount: number;
  staleWorkersMarkedOffline: number;
}

/**
 * Bounded-batch recovery sweep safe for multiple workers running simultaneously.
 *
 * 1. Reaps expired RUNNING leases:
 *    - Retryable (`attempts < maxAttempts`) -> READY with bounded exponential backoff `nextRunAt`.
 *    - Exhausted (`attempts >= maxAttempts`) -> FAILED with durable `needsPropagation: true`.
 * 2. Resumes interrupted `needsUnlock: true` reconciliation.
 * 3. Resumes interrupted `needsPropagation: true` failure blocking.
 * 4. Marks stale ONLINE workers OFFLINE based on `WORKER_STALE_MS`.
 */
export async function runRecoverySweep(options: {
  projectId?: Types.ObjectId;
  now?: Date;
  batchSize?: number;
  randomFn?: () => number;
  workerStaleMs?: number;
} = {}): Promise<RecoverySummary> {
  const now = options.now ?? new Date();
  const batchSize = Math.min(200, Math.max(1, options.batchSize ?? RECOVERY_BATCH_SIZE));
  const workerStaleMs = options.workerStaleMs ?? env.WORKER_STALE_MS;

  const expiredFilter: Record<string, unknown> = {
    status: 'RUNNING',
    leaseExpiresAt: { $lt: now },
  };
  if (options.projectId) {
    expiredFilter.projectId = options.projectId;
  }

  const expiredTasks = await Task.find(expiredFilter)
    .sort({ leaseExpiresAt: 1 })
    .limit(batchSize);

  let requeuedCount = 0;
  let failedCount = 0;
  const affectedProjects = new Set<string>();

  for (const task of expiredTasks) {
    const isExhausted = task.attempts >= task.maxAttempts;
    const historyEntry = buildExecutionHistoryEntry({
      executionId: task.executionId ?? `expired-${task.fencingGeneration}`,
      attempt: task.attempts,
      fencingGeneration: task.fencingGeneration,
      workerId: task.workerId,
      status: 'LEASE_EXPIRED',
      startedAt: task.startedAt,
      finishedAt: now,
      errorMessage: isExhausted
        ? `Lease expired with no remaining attempts (${task.attempts}/${task.maxAttempts})`
        : `Lease expired; re-queued for attempt ${task.attempts + 1}/${task.maxAttempts}`,
    });

    if (isExhausted) {
      const failed = await Task.findOneAndUpdate(
        {
          _id: task._id,
          status: 'RUNNING',
          fencingGeneration: task.fencingGeneration,
          leaseExpiresAt: { $lt: now },
        },
        {
          $set: {
            status: 'FAILED',
            leaseToken: null,
            leaseExpiresAt: null,
            lastHeartbeatAt: null,
            failedAt: now,
            nextRunAt: null,
            failureReason: 'Lease expired with no remaining retry attempts',
            needsPropagation: true,
            progressMessage: 'Lease expired (attempts exhausted)',
          },
          $push: {
            ...buildExecutionLogPush(
              'ERROR',
              'Lease expired with no remaining attempts; marked FAILED by recovery sweep',
              now
            ),
            ...buildExecutionHistoryPush(historyEntry),
          },
        },
        { returnDocument: 'after' }
      );
      if (failed) {
        failedCount += 1;
        affectedProjects.add(failed.projectId.toString());
      }
    } else {
      const backoffMs = calculateRetryBackoffMs(task.attempts, { randomFn: options.randomFn });
      const nextRunAt = new Date(now.getTime() + backoffMs);
      const requeued = await Task.findOneAndUpdate(
        {
          _id: task._id,
          status: 'RUNNING',
          fencingGeneration: task.fencingGeneration,
          leaseExpiresAt: { $lt: now },
        },
        {
          $set: {
            status: 'READY',
            claimedBy: null,
            workerId: null,
            leaseToken: null,
            leaseExpiresAt: null,
            lastHeartbeatAt: null,
            executionId: null,
            startedAt: null,
            nextRunAt,
            progress: 0,
            progressMessage: `Lease expired; retry scheduled in ${Math.ceil(backoffMs / 1000)}s`,
          },
          $push: {
            ...buildExecutionLogPush(
              'WARN',
              `Lease expired; re-queued to READY with ${backoffMs}ms backoff (nextRunAt: ${nextRunAt.toISOString()})`,
              now
            ),
            ...buildExecutionHistoryPush(historyEntry),
          },
        },
        { returnDocument: 'after' }
      );
      if (requeued) {
        requeuedCount += 1;
      }
    }
  }

  let unlockedCount = 0;
  let blockedCount = 0;

  if (options.projectId) {
    const unlocked = await reconcileProjectReadiness(options.projectId);
    const blocked = await propagateTerminalFailures(options.projectId);
    unlockedCount += unlocked.length;
    blockedCount += blocked.length;
  } else {
    const [unlockProjects, propProjects] = await Promise.all([
      Task.distinct('projectId', { status: 'COMPLETED', needsUnlock: true }),
      Task.distinct('projectId', { status: 'FAILED', needsPropagation: true }),
    ]);

    const projectIds = new Set<string>(affectedProjects);
    for (const pid of unlockProjects.slice(0, batchSize)) {
      projectIds.add(String(pid));
    }
    for (const pid of propProjects.slice(0, batchSize)) {
      projectIds.add(String(pid));
    }

    for (const pid of projectIds) {
      const sample = await Task.findOne({ projectId: pid }, { projectId: 1 }).lean();
      if (!sample) {
        continue;
      }
      const unlocked = await reconcileProjectReadiness(sample.projectId).catch(() => []);
      unlockedCount += unlocked.length;
      const blocked = await propagateTerminalFailures(sample.projectId).catch(() => []);
      blockedCount += blocked.length;
    }
  }

  const staleCutoff = new Date(now.getTime() - workerStaleMs);
  const staleWorkers = await WorkerRegistration.updateMany(
    {
      status: { $in: ['ONLINE', 'SHUTTING_DOWN'] },
      lastHeartbeatAt: { $lt: staleCutoff },
    },
    {
      $set: {
        status: 'OFFLINE',
        stoppedAt: now,
        activeCount: 0,
        activeTaskIds: [],
        activeProjectIds: [],
      },
    }
  );

  return {
    requeuedCount,
    failedCount,
    unlockedCount,
    blockedCount,
    staleWorkersMarkedOffline: staleWorkers.modifiedCount,
  };
}
