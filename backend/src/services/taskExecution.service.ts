import {
  assertSerializedSizeLimit,
  MAX_HANDLER_OUTPUT_BYTES,
} from '../handlers/types.js';
import { Task, type TaskDocument, type TaskStatus } from '../models/task.model.js';
import { AppError } from '../utils/errors.js';
import { toObjectId } from '../utils/objectId.js';
import { buildExecutionLogPush, reconcileProjectReadiness } from './dag.service.js';
import { propagateTerminalFailures } from './taskFailurePropagation.service.js';
import {
  buildExecutionHistoryEntry,
  buildExecutionHistoryPush,
  calculateRetryBackoffMs,
  type LeaseOwnership,
} from './taskLease.service.js';

export interface CompleteFencedInput {
  ownership: LeaseOwnership;
  message?: string;
  outputResult?: unknown;
  now?: Date;
}

export interface FailFencedInput {
  ownership: LeaseOwnership;
  errorMessage: string;
  now?: Date;
  randomFn?: () => number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  jitterMs?: number;
}

/**
 * Completes a RUNNING task strictly conditioned on exact workerId, leaseToken,
 * fencingGeneration, and unexpired lease. Sets durable `needsUnlock: true` and
 * reconciles downstream readiness immediately.
 */
export async function completeFencedTask(
  input: CompleteFencedInput
): Promise<{ task: TaskDocument; unlockedTasks: TaskDocument[] }> {
  const now = input.now ?? new Date();
  const taskOid = toObjectId(input.ownership.taskId, 'taskId');

  if (input.outputResult !== undefined) {
    assertSerializedSizeLimit(input.outputResult, MAX_HANDLER_OUTPUT_BYTES, 'outputResult');
  }

  const existing = await Task.findById(taskOid, {
    executionId: 1,
    attempts: 1,
    startedAt: 1,
  }).lean();
  if (!existing) {
    throw new AppError(404, 'TASK_NOT_FOUND', 'Task not found');
  }

  const historyEntry = buildExecutionHistoryEntry({
    executionId: existing.executionId ?? `exec-${input.ownership.fencingGeneration}`,
    attempt: existing.attempts,
    fencingGeneration: input.ownership.fencingGeneration,
    workerId: input.ownership.workerId,
    status: 'COMPLETED',
    startedAt: existing.startedAt,
    finishedAt: now,
  });

  const setFields: Record<string, unknown> = {
    status: 'COMPLETED',
    leaseToken: null,
    leaseExpiresAt: null,
    lastHeartbeatAt: now,
    completedAt: now,
    nextRunAt: null,
    progress: 100,
    progressMessage: 'Completed',
    failureReason: null,
    needsUnlock: true,
    needsPropagation: false,
  };
  if (input.outputResult !== undefined) {
    setFields.outputResult = input.outputResult;
  }

  const filter: Record<string, unknown> = {
    _id: taskOid,
    status: 'RUNNING',
    workerId: input.ownership.workerId,
    leaseToken: input.ownership.leaseToken,
    fencingGeneration: input.ownership.fencingGeneration,
    leaseExpiresAt: { $gte: now },
  };
  if (input.ownership.claimedBy !== undefined) {
    filter.claimedBy = input.ownership.claimedBy;
  }
  if (input.ownership.expectedAttempts !== undefined) {
    filter.attempts = input.ownership.expectedAttempts;
  }

  const completed = await Task.findOneAndUpdate(
    filter,
    {
      $set: setFields,
      $push: {
        ...buildExecutionLogPush(
          'INFO',
          input.message ?? 'Task completed successfully',
          now
        ),
        ...buildExecutionHistoryPush(historyEntry),
      },
    },
    { returnDocument: 'after' }
  );

  if (!completed) {
    throw new AppError(
      409,
      'LEASE_FENCED',
      'Task ownership changed or lease expired; stale worker completion rejected'
    );
  }

  const unlockedTasks = await reconcileProjectReadiness(completed.projectId);
  return { task: completed, unlockedTasks };
}

/**
 * Records a worker execution failure strictly conditioned on exact workerId,
 * leaseToken, fencingGeneration, and unexpired lease.
 *
 * Schedules bounded exponential backoff (`nextRunAt`) when attempts remain,
 * or transitions to terminal FAILED with durable `needsPropagation: true`.
 */
export async function failFencedTask(
  input: FailFencedInput
): Promise<{ task: TaskDocument; requeued: boolean; blockedTasks: TaskDocument[] }> {
  const taskOid = toObjectId(input.ownership.taskId, 'taskId');
  const initial = await Task.findById(taskOid).select('+leaseToken');
  if (!initial) {
    throw new AppError(404, 'TASK_NOT_FOUND', 'Task not found');
  }

  let existing = initial;

  for (let loop = 0; loop < 2; loop += 1) {
    const now = input.now ?? new Date();
    const shouldRetry = existing.attempts < existing.maxAttempts;
    const nextStatus: TaskStatus = shouldRetry ? 'READY' : 'FAILED';
    const backoffMs = shouldRetry
      ? calculateRetryBackoffMs(existing.attempts, {
          baseDelayMs: input.baseDelayMs,
          maxDelayMs: input.maxDelayMs,
          jitterMs: input.jitterMs,
          randomFn: input.randomFn,
        })
      : 0;
    const nextRunAt = shouldRetry ? new Date(now.getTime() + backoffMs) : null;

    const historyEntry = buildExecutionHistoryEntry({
      executionId: existing.executionId ?? `exec-${input.ownership.fencingGeneration}`,
      attempt: existing.attempts,
      fencingGeneration: input.ownership.fencingGeneration,
      workerId: input.ownership.workerId,
      status: 'FAILED',
      startedAt: existing.startedAt,
      finishedAt: now,
      errorMessage: input.errorMessage,
    });

    const reason = input.errorMessage.slice(0, 500);
    const logMessage = shouldRetry
      ? `${reason} — retry scheduled with ${backoffMs}ms backoff (attempt ${existing.attempts}/${existing.maxAttempts})`
      : `${reason} — max attempts reached (${existing.attempts}/${existing.maxAttempts}); marked FAILED`;

    const setFields: Record<string, unknown> = shouldRetry
      ? {
          status: nextStatus,
          claimedBy: null,
          workerId: null,
          leaseToken: null,
          leaseExpiresAt: null,
          lastHeartbeatAt: null,
          executionId: null,
          startedAt: null,
          nextRunAt,
          failureReason: reason,
          progress: 0,
          progressMessage: `Retry scheduled in ${Math.ceil(backoffMs / 1000)}s`,
        }
      : {
          status: nextStatus,
          leaseToken: null,
          leaseExpiresAt: null,
          lastHeartbeatAt: now,
          failedAt: now,
          nextRunAt: null,
          failureReason: reason,
          needsPropagation: true,
          progressMessage: 'Terminal failure (attempts exhausted)',
        };

    const filter: Record<string, unknown> = {
      _id: existing._id,
      status: 'RUNNING',
      workerId: input.ownership.workerId,
      leaseToken: input.ownership.leaseToken,
      fencingGeneration: input.ownership.fencingGeneration,
      leaseExpiresAt: { $gte: now },
      maxAttempts: existing.maxAttempts,
    };
    if (input.ownership.claimedBy !== undefined) {
      filter.claimedBy = input.ownership.claimedBy;
    }
    if (input.ownership.expectedAttempts !== undefined) {
      filter.attempts = input.ownership.expectedAttempts;
    }

    const updated = await Task.findOneAndUpdate(
      filter,
      {
        $set: setFields,
        $push: {
          ...buildExecutionLogPush(shouldRetry ? 'WARN' : 'ERROR', logMessage, now),
          ...buildExecutionHistoryPush(historyEntry),
        },
      },
      { returnDocument: 'after' }
    );

    if (updated) {
      const blockedTasks = shouldRetry ? [] : await propagateTerminalFailures(updated.projectId);
      return { task: updated, requeued: shouldRetry, blockedTasks };
    }

    const latest = await Task.findById(existing._id).select('+leaseToken');
    if (!latest) {
      throw new AppError(404, 'TASK_NOT_FOUND', 'Task not found');
    }

    const onlyMaxAttemptsChanged =
      latest.status === 'RUNNING' &&
      latest.workerId === input.ownership.workerId &&
      latest.leaseToken === input.ownership.leaseToken &&
      latest.fencingGeneration === input.ownership.fencingGeneration &&
      latest.leaseExpiresAt !== null &&
      latest.leaseExpiresAt >= now &&
      latest.maxAttempts !== existing.maxAttempts;

    if (onlyMaxAttemptsChanged && loop === 0) {
      existing = latest;
      continue;
    }

    if (onlyMaxAttemptsChanged) {
      throw new AppError(
        409,
        'TASK_STATE_CHANGED',
        'Task retry limit changed concurrently; please retry'
      );
    }

    throw new AppError(
      409,
      'LEASE_FENCED',
      'Task ownership changed or lease expired; stale worker failure rejected'
    );
  }

  throw new AppError(
    409,
    'TASK_STATE_CHANGED',
    'Task retry limit changed concurrently; please retry'
  );
}
