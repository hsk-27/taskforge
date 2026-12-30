import { randomUUID } from 'node:crypto';
import type { Types } from 'mongoose';
import { env } from '../config/env.js';
import { HANDLER_TYPES } from '../handlers/types.js';
import { Project } from '../models/project.model.js';
import { Task, type TaskDocument } from '../models/task.model.js';
import { buildExecutionLogPush } from './dag.service.js';

export interface ClaimOptions {
  projectId?: Types.ObjectId;
  claimedBy?: Types.ObjectId | null;
  workerId: string | null;
  leaseDurationMs?: number;
  executableOnly?: boolean;
  now?: Date;
}

export interface ClaimedTaskRecord {
  task: TaskDocument;
  leaseToken: string;
  executionId: string;
  fencingGeneration: number;
}

/**
 * Single authoritative atomic job claim query used by both Express API claims
 * and independent background worker processes.
 *
 * Guarantees:
 * - Excludes projects marked `deleting: true`.
 * - Respects scheduled retry backoff (`nextRunAt <= now` or `null`).
 * - Claims only registered `handlerType` tasks when `executableOnly` is true.
 * - Assigns a fresh secret `leaseToken`, `executionId`, and monotonic `fencingGeneration`.
 * - Verifies post-claim that the project did not enter deletion concurrently; if it did,
 *   rolls the task back cleanly so a worker never executes work from a deleting project.
 */
export async function claimTaskAtomically(
  options: ClaimOptions
): Promise<ClaimedTaskRecord | null> {
  const now = options.now ?? new Date();
  const leaseDurationMs = options.leaseDurationMs ?? env.DEFAULT_LEASE_DURATION_MS;
  const leaseExpiresAt = new Date(now.getTime() + leaseDurationMs);
  const leaseToken = randomUUID();
  const executionId = randomUUID();
  const workerLabel =
    options.workerId ?? (options.claimedBy ? `user:${options.claimedBy.toString()}` : 'worker');

  let projectFilter: Record<string, unknown>;
  if (options.projectId) {
    const projectOk = await Project.exists({
      _id: options.projectId,
      deleting: { $ne: true },
    });
    if (!projectOk) {
      return null;
    }
    projectFilter = { projectId: options.projectId };
  } else {
    const deletingProjects = await Project.find({ deleting: true }, { _id: 1 }).lean();
    projectFilter =
      deletingProjects.length > 0
        ? { projectId: { $nin: deletingProjects.map((p) => p._id) } }
        : {};
  }

  const eligibility: Record<string, unknown> = {
    ...projectFilter,
    $and: [
      {
        $or: [
          {
            status: 'READY',
            $or: [{ nextRunAt: null }, { nextRunAt: { $lte: now } }],
          },
          {
            status: 'RUNNING',
            leaseExpiresAt: { $lt: now },
            $expr: { $lt: ['$attempts', '$maxAttempts'] },
          },
        ],
      },
    ],
  };

  if (options.executableOnly) {
    eligibility.handlerType = { $in: [...HANDLER_TYPES] };
  }

  const claimed = await Task.findOneAndUpdate(
    eligibility,
    {
      $set: {
        status: 'RUNNING',
        claimedBy: options.claimedBy ?? null,
        workerId: options.workerId,
        leaseToken,
        executionId,
        leaseExpiresAt,
        startedAt: now,
        lastHeartbeatAt: now,
        nextRunAt: null,
        progress: 0,
        progressMessage: `Claimed by ${workerLabel}`,
        failureReason: null,
        blockedByTaskId: null,
        blockedReason: null,
      },
      $inc: {
        attempts: 1,
        fencingGeneration: 1,
      },
      $push: buildExecutionLogPush(
        'INFO',
        `Claimed by ${workerLabel} (execution ${executionId.slice(0, 8)}, lease expires at ${leaseExpiresAt.toISOString()})`,
        now
      ),
    },
    {
      sort: { priority: -1, createdAt: 1 },
      returnDocument: 'after',
    }
  ).select('+leaseToken');

  if (!claimed) {
    return null;
  }

  // Close the claim-vs-project-delete race on standalone MongoDB without multi-doc transactions.
  const projectStillActive = await Project.exists({
    _id: claimed.projectId,
    deleting: { $ne: true },
  });
  if (!projectStillActive) {
    await Task.updateOne(
      {
        _id: claimed._id,
        status: 'RUNNING',
        leaseToken,
        fencingGeneration: claimed.fencingGeneration,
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
          progress: 0,
          progressMessage: null,
        },
        $inc: { attempts: -1 },
        $push: buildExecutionLogPush(
          'WARN',
          'Claim rolled back because project entered deletion',
          new Date()
        ),
      }
    );
    return null;
  }

  return {
    task: claimed,
    leaseToken,
    executionId,
    fencingGeneration: claimed.fencingGeneration,
  };
}
