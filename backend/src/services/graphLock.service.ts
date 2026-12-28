import { randomUUID } from 'node:crypto';
import type { Types } from 'mongoose';
import { Project } from '../models/project.model.js';
import { AppError } from '../utils/errors.js';
import { logger } from '../utils/logger.js';

const LOCK_TTL_MS = 10_000;
const LOCK_WAIT_TIMEOUT_MS = 5_000;
const BASE_RETRY_DELAY_MS = 10;
const MAX_RETRY_DELAY_MS = 80;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export interface GraphLockOptions {
  allowDeleting?: boolean;
  bumpGraphVersion?: boolean;
  keepLockOnSuccess?: boolean;
  lockTtlMs?: number;
  waitTimeoutMs?: number;
}

export interface GraphLockContext {
  token: string;
  expiresAt: Date;
  assertStillHeld: () => void;
}

/**
 * Serializes project-scoped DAG mutations, readiness reconciliation, and deletion
 * via an atomic lease stored directly on the Project document in MongoDB.
 *
 * Works across multiple backend instances and on standalone MongoDB 7 deployments
 * without requiring multi-document replica-set transactions or process-local mutexes.
 */
export async function withProjectGraphLock<T>(
  projectId: Types.ObjectId,
  fn: (ctx: GraphLockContext) => Promise<T>,
  options: GraphLockOptions = {}
): Promise<T> {
  const {
    allowDeleting = false,
    bumpGraphVersion = false,
    keepLockOnSuccess = false,
    lockTtlMs = LOCK_TTL_MS,
    waitTimeoutMs = LOCK_WAIT_TIMEOUT_MS,
  } = options;

  const token = randomUUID();
  const deadline = Date.now() + waitTimeoutMs;
  let attempt = 0;
  let expiresAt: Date | null = null;

  while (Date.now() <= deadline) {
    const now = new Date();
    const candidateExpiry = new Date(now.getTime() + lockTtlMs);
    const filter: Record<string, unknown> = {
      _id: projectId,
      $or: [{ graphLock: null }, { 'graphLock.expiresAt': { $lt: now } }],
    };
    if (!allowDeleting) {
      filter.deleting = { $ne: true };
    }

    const acquired = await Project.findOneAndUpdate(
      filter,
      { $set: { graphLock: { token, expiresAt: candidateExpiry } } },
      { projection: { _id: 1, deleting: 1 }, returnDocument: 'after' }
    ).lean();

    if (acquired) {
      expiresAt = candidateExpiry;
      break;
    }

    // Distinguish missing or deleting project from genuine lock contention.
    const existing = await Project.findById(projectId, { deleting: 1 }).lean();
    if (!existing) {
      throw new AppError(404, 'PROJECT_NOT_FOUND', 'Project not found');
    }
    if (!allowDeleting && existing.deleting) {
      throw new AppError(
        409,
        'PROJECT_DELETING',
        'Project is currently being deleted and cannot accept new modifications'
      );
    }

    attempt += 1;
    const backoff = Math.min(MAX_RETRY_DELAY_MS, BASE_RETRY_DELAY_MS * Math.pow(1.5, Math.min(attempt, 6)));
    const jitter = Math.floor(Math.random() * 10);
    await sleep(backoff + jitter);
  }

  if (!expiresAt) {
    throw new AppError(
      409,
      'GRAPH_BUSY',
      'Project dependency graph is busy with another operation; please retry'
    );
  }

  const lockExpiryMs = expiresAt.getTime();
  const ctx: GraphLockContext = {
    token,
    expiresAt,
    assertStillHeld(): void {
      if (Date.now() >= lockExpiryMs - 250) {
        throw new AppError(
          409,
          'GRAPH_LOCK_EXPIRED',
          'Graph operation exceeded its lease window; please retry'
        );
      }
    },
  };

  let succeeded = false;
  try {
    const result = await fn(ctx);
    succeeded = true;
    return result;
  } finally {
    if (!(succeeded && keepLockOnSuccess)) {
      const releaseUpdate: Record<string, unknown> = { $set: { graphLock: null } };
      if (succeeded && bumpGraphVersion) {
        releaseUpdate.$inc = { graphVersion: 1 };
      }
      // Owner-token condition ensures a delayed process never releases a newer holder's lock.
      try {
        const releaseResult = await Project.updateOne(
          { _id: projectId, 'graphLock.token': token },
          releaseUpdate
        );
        if (releaseResult.matchedCount === 0) {
          logger.warn('graph_lock_release_missed', {
            projectId: projectId.toString(),
            bumpedGraphVersion: succeeded && bumpGraphVersion,
          });
        }
      } catch (releaseErr: unknown) {
        logger.warn('graph_lock_release_failed', {
          projectId: projectId.toString(),
          error: releaseErr,
        });
      }
    }
  }
}
