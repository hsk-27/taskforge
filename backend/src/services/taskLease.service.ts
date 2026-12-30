import type { Types } from 'mongoose';
import { env } from '../config/env.js';
import {
  MAX_EXECUTION_HISTORY,
  Task,
  type ExecutionOutcome,
  type IExecutionHistoryEntry,
  type TaskDocument,
} from '../models/task.model.js';
import { toObjectId } from '../utils/objectId.js';
import { buildExecutionLogPush } from './dag.service.js';

export interface LeaseOwnership {
  taskId: string;
  workerId: string | null;
  leaseToken: string | null;
  fencingGeneration: number;
  claimedBy?: Types.ObjectId | null;
  expectedAttempts?: number;
}

export interface BackoffOptions {
  baseDelayMs?: number;
  maxDelayMs?: number;
  jitterMs?: number;
  randomFn?: () => number;
}

/**
 * Bounded exponential retry backoff with jitter:
 *   delay = min(maxDelayMs, baseDelayMs * 2^(attempt - 1) + floor(random() * jitterMs))
 * Guaranteed never to exceed maxDelayMs.
 */
export function calculateRetryBackoffMs(attempt: number, options: BackoffOptions = {}): number {
  const baseDelayMs = Math.max(0, options.baseDelayMs ?? env.RETRY_BASE_DELAY_MS);
  const maxDelayMs = Math.max(baseDelayMs, options.maxDelayMs ?? env.RETRY_MAX_DELAY_MS);
  const jitterMs = Math.max(0, options.jitterMs ?? env.RETRY_JITTER_MS);
  const randomFn = options.randomFn ?? Math.random;

  const exponent = Math.max(0, attempt - 1);
  const exponential = Math.min(maxDelayMs, baseDelayMs * 2 ** exponent);
  const boundedSample = Math.min(1, Math.max(0, randomFn()));
  const jitter = Math.floor(boundedSample * jitterMs);

  return Math.min(maxDelayMs, exponential + jitter);
}

export function buildExecutionHistoryEntry(input: {
  executionId: string;
  attempt: number;
  fencingGeneration: number;
  workerId: string | null;
  status: ExecutionOutcome;
  startedAt: Date | null;
  finishedAt: Date;
  errorMessage?: string;
}): IExecutionHistoryEntry {
  const durationMs = input.startedAt
    ? Math.max(0, input.finishedAt.getTime() - input.startedAt.getTime())
    : null;
  const entry: IExecutionHistoryEntry = {
    executionId: input.executionId,
    attempt: input.attempt,
    fencingGeneration: input.fencingGeneration,
    workerId: input.workerId,
    status: input.status,
    startedAt: input.startedAt,
    finishedAt: input.finishedAt,
    durationMs,
  };
  if (input.errorMessage !== undefined) {
    entry.errorMessage = input.errorMessage.slice(0, 500);
  }
  return entry;
}

export function buildExecutionHistoryPush(entry: IExecutionHistoryEntry) {
  return {
    executionHistory: {
      $each: [entry],
      $slice: -MAX_EXECUTION_HISTORY,
    },
  };
}

export function isLeaseActive(
  task: Pick<TaskDocument, 'status' | 'leaseExpiresAt'>,
  now: Date
): boolean {
  return task.status === 'RUNNING' && task.leaseExpiresAt !== null && task.leaseExpiresAt >= now;
}

/**
 * Conditionally renews an active worker lease matching exact workerId, leaseToken,
 * and fencingGeneration. An expired lease can never be revived by its previous owner.
 */
export async function renewTaskLease(
  ownership: LeaseOwnership,
  leaseDurationMs: number = env.DEFAULT_LEASE_DURATION_MS,
  now: Date = new Date()
): Promise<TaskDocument | null> {
  const taskOid = toObjectId(ownership.taskId, 'taskId');
  const nextExpiry = new Date(now.getTime() + leaseDurationMs);

  return Task.findOneAndUpdate(
    {
      _id: taskOid,
      status: 'RUNNING',
      workerId: ownership.workerId,
      leaseToken: ownership.leaseToken,
      fencingGeneration: ownership.fencingGeneration,
      leaseExpiresAt: { $gte: now },
    },
    {
      $set: {
        leaseExpiresAt: nextExpiry,
        lastHeartbeatAt: now,
      },
    },
    { returnDocument: 'after' }
  );
}

/**
 * Updates progress (0..100) only when caller still holds the valid fenced lease.
 */
export async function updateTaskProgress(
  ownership: LeaseOwnership,
  progress: number,
  message: string,
  now: Date = new Date()
): Promise<boolean> {
  const taskOid = toObjectId(ownership.taskId, 'taskId');
  const boundedProgress = Math.min(100, Math.max(0, Math.round(progress)));

  const res = await Task.updateOne(
    {
      _id: taskOid,
      status: 'RUNNING',
      workerId: ownership.workerId,
      leaseToken: ownership.leaseToken,
      fencingGeneration: ownership.fencingGeneration,
      leaseExpiresAt: { $gte: now },
    },
    {
      $set: {
        progress: boundedProgress,
        progressMessage: message.slice(0, 300),
        lastHeartbeatAt: now,
      },
    }
  );
  return res.modifiedCount > 0 || res.matchedCount > 0;
}

/**
 * Appends an execution log entry strictly conditioned on active fenced ownership.
 */
export async function appendFencedTaskLog(
  ownership: LeaseOwnership,
  level: 'INFO' | 'WARN' | 'ERROR',
  message: string,
  now: Date = new Date()
): Promise<boolean> {
  const taskOid = toObjectId(ownership.taskId, 'taskId');
  const res = await Task.updateOne(
    {
      _id: taskOid,
      status: 'RUNNING',
      workerId: ownership.workerId,
      leaseToken: ownership.leaseToken,
      fencingGeneration: ownership.fencingGeneration,
      leaseExpiresAt: { $gte: now },
    },
    {
      $push: buildExecutionLogPush(level, message.slice(0, 1000), now),
    }
  );
  return res.matchedCount > 0;
}

/**
 * Releases a task back to READY during cooperative graceful shutdown strictly
 * when ownership and lease validity still hold.
 */
export async function releaseTaskLeaseOnShutdown(
  ownership: LeaseOwnership,
  executionId: string,
  attempt: number,
  startedAt: Date | null,
  reason: string,
  now: Date = new Date()
): Promise<boolean> {
  const taskOid = toObjectId(ownership.taskId, 'taskId');
  const historyEntry = buildExecutionHistoryEntry({
    executionId,
    attempt,
    fencingGeneration: ownership.fencingGeneration,
    workerId: ownership.workerId,
    status: 'CANCELLED',
    startedAt,
    finishedAt: now,
    errorMessage: reason,
  });

  const updated = await Task.findOneAndUpdate(
    {
      _id: taskOid,
      status: 'RUNNING',
      workerId: ownership.workerId,
      leaseToken: ownership.leaseToken,
      fencingGeneration: ownership.fencingGeneration,
      leaseExpiresAt: { $gte: now },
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
        nextRunAt: now,
        progress: 0,
        progressMessage: 'Released during graceful worker shutdown',
      },
      $push: {
        ...buildExecutionLogPush('WARN', `${reason}; released back to READY`, now),
        ...buildExecutionHistoryPush(historyEntry),
      },
    },
    { returnDocument: 'after' }
  );

  return updated !== null;
}
