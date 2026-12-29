import { env } from '../config/env.js';
import { Project } from '../models/project.model.js';
import {
  Task,
  type IExecutionLog,
  type TaskDocument,
  type TaskStatus,
} from '../models/task.model.js';
import { AppError } from '../utils/errors.js';
import { toObjectId } from '../utils/objectId.js';
import {
  areDependenciesCompleted,
  buildDagView,
  buildExecutionLogPush,
  MAX_TASKS_PER_PROJECT,
  reconcileProjectReadiness,
  validateDependencies,
  type DagNodeRef,
  type DagView,
} from './dag.service.js';
import { withProjectGraphLock } from './graphLock.service.js';
import { assertProjectAccess } from './project.service.js';

export interface TaskView {
  id: string;
  projectId: string;
  title: string;
  description: string;
  status: TaskStatus;
  priority: number;
  dependsOn: string[];
  claimedBy: string | null;
  workerId: string | null;
  leaseExpiresAt: Date | null;
  attempts: number;
  maxAttempts: number;
  executionLogs: IExecutionLog[];
  createdAt: Date;
  updatedAt: Date;
}

export function toTaskView(task: TaskDocument): TaskView {
  return {
    id: task._id.toString(),
    projectId: task.projectId.toString(),
    title: task.title,
    description: task.description,
    status: task.status,
    priority: task.priority,
    dependsOn: task.dependsOn.map((id) => id.toString()),
    claimedBy: task.claimedBy ? task.claimedBy.toString() : null,
    workerId: task.workerId,
    leaseExpiresAt: task.leaseExpiresAt,
    attempts: task.attempts,
    maxAttempts: task.maxAttempts,
    executionLogs: task.executionLogs,
    createdAt: task.createdAt,
    updatedAt: task.updatedAt,
  };
}

async function loadProjectDagRefs(projectId: string): Promise<{
  refs: DagNodeRef[];
  statusById: Map<string, TaskStatus>;
}> {
  const tasks = await Task.find(
    { projectId: toObjectId(projectId, 'projectId') },
    { dependsOn: 1, status: 1 }
  ).lean();

  const refs: DagNodeRef[] = [];
  const statusById = new Map<string, TaskStatus>();

  for (const task of tasks) {
    const id = task._id.toString();
    refs.push({
      id,
      dependsOn: task.dependsOn.map((d) => d.toString()),
      status: task.status,
    });
    statusById.set(id, task.status);
  }

  return { refs, statusById };
}

export async function listTasks(
  projectId: string,
  userId: string,
  query: { status?: TaskStatus; sort: 'priority' | 'createdAt' }
): Promise<TaskView[]> {
  await assertProjectAccess(projectId, userId);

  const filter: { projectId: ReturnType<typeof toObjectId>; status?: TaskStatus } = {
    projectId: toObjectId(projectId, 'projectId'),
  };
  if (query.status) {
    filter.status = query.status;
  }

  const sortOrder: Record<string, 1 | -1> =
    query.sort === 'createdAt'
      ? { createdAt: 1 }
      : { priority: -1, createdAt: 1 };

  const tasks = await Task.find(filter).sort(sortOrder);
  return tasks.map(toTaskView);
}

export async function getTaskById(taskId: string, userId: string): Promise<TaskView> {
  const task = await Task.findById(toObjectId(taskId, 'taskId'));
  if (!task) {
    throw new AppError(404, 'TASK_NOT_FOUND', 'Task not found');
  }
  await assertProjectAccess(task.projectId.toString(), userId);
  return toTaskView(task);
}

export async function createTask(
  projectId: string,
  userId: string,
  input: {
    title: string;
    description: string;
    priority: number;
    maxAttempts: number;
    dependsOn: string[];
  }
): Promise<TaskView> {
  await assertProjectAccess(projectId, userId, ['ADMIN', 'MEMBER']);
  const projectOid = toObjectId(projectId, 'projectId');

  // Serialized under the project graph lock to enforce limits, DAG validity, and deletion safety.
  return withProjectGraphLock(
    projectOid,
    async (ctx) => {
      const { refs, statusById } = await loadProjectDagRefs(projectId);
      if (refs.length >= MAX_TASKS_PER_PROJECT) {
        throw new AppError(
          400,
          'GRAPH_LIMIT_EXCEEDED',
          `Project has reached the maximum limit of ${MAX_TASKS_PER_PROJECT} tasks`,
          { maxTasksPerProject: MAX_TASKS_PER_PROJECT, actual: refs.length }
        );
      }

      const validatedDependsOn = validateDependencies(refs, '__new_task__', input.dependsOn);
      const initialStatus: TaskStatus = areDependenciesCompleted(statusById, validatedDependsOn)
        ? 'READY'
        : 'PENDING';

      ctx.assertStillHeld();
      const task = await Task.create({
        projectId: projectOid,
        title: input.title,
        description: input.description,
        status: initialStatus,
        priority: input.priority,
        maxAttempts: input.maxAttempts,
        dependsOn: validatedDependsOn.map((id) => toObjectId(id, 'dependency taskId')),
        needsUnlock: false,
        executionLogs: [
          {
            timestamp: new Date(),
            level: 'INFO',
            message: `Task created with initial status ${initialStatus}`,
          },
        ],
      });

      // Compensate if the graph lock expired or project deletion started during insert.
      const stillOwned = await Project.exists({
        _id: projectOid,
        deleting: { $ne: true },
        'graphLock.token': ctx.token,
      });
      if (!stillOwned) {
        await Task.deleteOne({ _id: task._id, projectId: projectOid });
        const exists = await Project.exists({ _id: projectOid });
        if (!exists) {
          throw new AppError(404, 'PROJECT_NOT_FOUND', 'Project not found');
        }
        throw new AppError(
          409,
          'GRAPH_LOCK_EXPIRED',
          'Project lock expired or deletion started during task creation; please retry'
        );
      }

      return toTaskView(task);
    },
    { bumpGraphVersion: true }
  );
}

export async function updateTask(
  taskId: string,
  userId: string,
  input: {
    title?: string;
    description?: string;
    priority?: number;
    maxAttempts?: number;
    dependsOn?: string[];
  }
): Promise<TaskView> {
  const initialTask = await Task.findById(toObjectId(taskId, 'taskId'));
  if (!initialTask) {
    throw new AppError(404, 'TASK_NOT_FOUND', 'Task not found');
  }

  await assertProjectAccess(initialTask.projectId.toString(), userId, ['ADMIN', 'MEMBER']);

  const setFields: Record<string, unknown> = {};
  if (input.title !== undefined) {
    setFields.title = input.title;
  }
  if (input.description !== undefined) {
    setFields.description = input.description;
  }
  if (input.priority !== undefined) {
    setFields.priority = input.priority;
  }
  if (input.maxAttempts !== undefined) {
    setFields.maxAttempts = input.maxAttempts;
  }

  // Non-topology edits do not need the project graph lock.
  if (input.dependsOn === undefined) {
    const updated = await Task.findOneAndUpdate(
      { _id: initialTask._id, projectId: initialTask.projectId },
      { $set: setFields },
      { returnDocument: 'after' }
    );
    if (!updated) {
      throw new AppError(404, 'TASK_NOT_FOUND', 'Task not found');
    }
    return toTaskView(updated);
  }

  const requestedDependsOn = input.dependsOn;
  return withProjectGraphLock(
    initialTask.projectId,
    async (ctx) => {
      // Re-read authoritative state inside the lock to prevent write-skew cycles.
      const task = await Task.findOne({ _id: initialTask._id, projectId: initialTask.projectId });
      if (!task) {
        throw new AppError(404, 'TASK_NOT_FOUND', 'Task not found');
      }

      const currentDepIds = task.dependsOn.map((id) => id.toString()).sort();
      const proposedDepIds = Array.from(new Set(requestedDependsOn)).sort();
      const depsChanged =
        currentDepIds.length !== proposedDepIds.length ||
        currentDepIds.some((id, idx) => id !== proposedDepIds[idx]);

      const filter: Record<string, unknown> = { _id: task._id, projectId: task.projectId };
      const update: Record<string, unknown> = {};

      if (depsChanged) {
        if (task.status === 'RUNNING' || task.status === 'COMPLETED') {
          throw new AppError(
            409,
            'INVALID_TASK_STATE',
            `Cannot modify dependencies while task is ${task.status}`
          );
        }

        const { refs, statusById } = await loadProjectDagRefs(task.projectId.toString());
        const validatedDependsOn = validateDependencies(refs, task._id.toString(), requestedDependsOn);
        setFields.dependsOn = validatedDependsOn.map((id) => toObjectId(id, 'dependency taskId'));
        // Guard against a concurrent worker claiming the task while dependencies are edited.
        filter.status = { $in: ['PENDING', 'READY', 'FAILED'] };

        if (task.status === 'PENDING' || task.status === 'READY') {
          const nextStatus: TaskStatus = areDependenciesCompleted(statusById, validatedDependsOn)
            ? 'READY'
            : 'PENDING';
          if (nextStatus !== task.status) {
            setFields.status = nextStatus;
            update.$push = buildExecutionLogPush(
              'INFO',
              `Dependencies updated; status changed to ${nextStatus}`
            );
          }
        }
      }

      update.$set = setFields;
      ctx.assertStillHeld();
      const updated = await Task.findOneAndUpdate(filter, update, { returnDocument: 'after' });
      if (!updated) {
        throw new AppError(
          409,
          'INVALID_TASK_STATE',
          'Task state changed concurrently and dependencies could not be modified'
        );
      }
      return toTaskView(updated);
    },
    { bumpGraphVersion: true }
  );
}

export async function deleteTask(taskId: string, userId: string): Promise<void> {
  const initialTask = await Task.findById(toObjectId(taskId, 'taskId'));
  if (!initialTask) {
    throw new AppError(404, 'TASK_NOT_FOUND', 'Task not found');
  }

  await assertProjectAccess(initialTask.projectId.toString(), userId, ['ADMIN']);

  // Serialized with dependency creation/updates so no new edge can reference `taskId` mid-delete.
  await withProjectGraphLock(
    initialTask.projectId,
    async (ctx) => {
      const task = await Task.findOne({ _id: initialTask._id, projectId: initialTask.projectId });
      if (!task) {
        throw new AppError(404, 'TASK_NOT_FOUND', 'Task not found');
      }

      if (task.status === 'RUNNING') {
        throw new AppError(409, 'TASK_RUNNING', 'Cannot delete a task while it is RUNNING');
      }

      const dependents = await Task.find(
        { projectId: task.projectId, dependsOn: task._id },
        { title: 1 }
      ).lean();

      if (dependents.length > 0) {
        throw new AppError(
          409,
          'TASK_HAS_DEPENDENTS',
          'Cannot delete task because other tasks depend on it',
          {
            dependentTaskIds: dependents.map((d) => d._id.toString()),
            dependentTitles: dependents.map((d) => d.title),
          }
        );
      }

      ctx.assertStillHeld();
      const deleted = await Task.deleteOne({
        _id: task._id,
        projectId: task.projectId,
        status: { $ne: 'RUNNING' },
      });
      if (deleted.deletedCount === 0) {
        throw new AppError(409, 'TASK_RUNNING', 'Cannot delete a task while it is RUNNING');
      }
    },
    { bumpGraphVersion: true }
  );
}

export async function getProjectDag(projectId: string, userId: string): Promise<DagView> {
  await assertProjectAccess(projectId, userId);
  const tasks = await Task.find({ projectId: toObjectId(projectId, 'projectId') }).sort({
    priority: -1,
    createdAt: 1,
  });
  return buildDagView(tasks);
}

export async function reconcileDag(
  projectId: string,
  userId: string
): Promise<{ unlockedTasks: TaskView[] }> {
  await assertProjectAccess(projectId, userId, ['ADMIN', 'MEMBER', 'WORKER']);
  const unlocked = await reconcileProjectReadiness(toObjectId(projectId, 'projectId'));
  return { unlockedTasks: unlocked.map(toTaskView) };
}

async function atomicClaimOnce(
  projectOid: ReturnType<typeof toObjectId>,
  userOid: ReturnType<typeof toObjectId>,
  userId: string,
  input: { leaseDurationMs?: number; workerId?: string }
): Promise<TaskDocument | null> {
  const now = new Date();
  const leaseDurationMs = input.leaseDurationMs ?? env.DEFAULT_LEASE_DURATION_MS;
  const leaseExpiresAt = new Date(now.getTime() + leaseDurationMs);
  const workerId = input.workerId ?? null;
  const workerLabel = workerId ?? `user:${userId}`;

  return Task.findOneAndUpdate(
    {
      projectId: projectOid,
      $or: [
        { status: 'READY' },
        {
          status: 'RUNNING',
          leaseExpiresAt: { $lt: now },
          $expr: { $lt: ['$attempts', '$maxAttempts'] },
        },
      ],
    },
    {
      $set: {
        status: 'RUNNING',
        claimedBy: userOid,
        workerId,
        leaseExpiresAt,
      },
      $inc: { attempts: 1 },
      $push: buildExecutionLogPush(
        'INFO',
        `Claimed by ${workerLabel} (lease expires at ${leaseExpiresAt.toISOString()})`,
        now
      ),
    },
    {
      sort: { priority: -1, createdAt: 1 },
      returnDocument: 'after',
    }
  );
}

/**
 * Atomically claims the highest-priority READY task (or a stale RUNNING lease
 * with remaining attempts) in a single MongoDB `findOneAndUpdate` operation.
 *
 * If nothing is claimable yet, checks for any durable `needsUnlock: true` completed
 * tasks left behind by a crashed completion handler, reconciles readiness, and
 * retries once.
 */
export async function claimNextJob(
  projectId: string,
  userId: string,
  input: { leaseDurationMs?: number; workerId?: string }
): Promise<TaskView | null> {
  await assertProjectAccess(projectId, userId, ['ADMIN', 'WORKER']);

  const projectOid = toObjectId(projectId, 'projectId');
  const userOid = toObjectId(userId, 'userId');

  const firstAttempt = await atomicClaimOnce(projectOid, userOid, userId, input);
  if (firstAttempt) {
    return toTaskView(firstAttempt);
  }

  const hasDirtyCompleted = await Task.exists({
    projectId: projectOid,
    status: 'COMPLETED',
    needsUnlock: true,
  });
  if (hasDirtyCompleted) {
    await reconcileProjectReadiness(projectOid);
    const recoveredAttempt = await atomicClaimOnce(projectOid, userOid, userId, input);
    if (recoveredAttempt) {
      return toTaskView(recoveredAttempt);
    }
  }

  return null;
}

function assertWorkerIdMatches(
  claimedWorkerId: string | null,
  providedWorkerId: string | undefined
): void {
  const normalizedProvided = providedWorkerId ?? null;
  if (claimedWorkerId !== normalizedProvided) {
    throw new AppError(
      409,
      'LEASE_NOT_OWNED',
      'Worker ID does not match the active lease holder'
    );
  }
}

function buildLeaseConflictError(
  task: TaskDocument,
  userId: string,
  now: Date,
  expectedAttempts?: number
): AppError {
  if (task.status !== 'RUNNING') {
    return new AppError(
      409,
      'TASK_NOT_RUNNING',
      `Task is currently ${task.status} and cannot be finalized`
    );
  }
  if (!task.leaseExpiresAt || task.leaseExpiresAt < now) {
    return new AppError(409, 'LEASE_EXPIRED', 'Task lease has expired and can be reclaimed');
  }
  if (!task.claimedBy || task.claimedBy.toString() !== userId) {
    return new AppError(409, 'LEASE_NOT_OWNED', 'Another user holds the active lease for this task');
  }
  if (expectedAttempts !== undefined && task.attempts !== expectedAttempts) {
    return new AppError(
      409,
      'LEASE_NOT_OWNED',
      'Task was reclaimed with a newer attempt; stale worker cannot finalize it'
    );
  }
  return new AppError(
    409,
    'LEASE_NOT_OWNED',
    'Worker ID does not match the active lease holder'
  );
}

export async function completeTask(
  taskId: string,
  userId: string,
  input: { message?: string; workerId?: string }
): Promise<{ task: TaskView; unlockedTasks: TaskView[] }> {
  const existing = await Task.findById(toObjectId(taskId, 'taskId'));
  if (!existing) {
    throw new AppError(404, 'TASK_NOT_FOUND', 'Task not found');
  }

  await assertProjectAccess(existing.projectId.toString(), userId, ['ADMIN', 'WORKER']);

  const now = new Date();
  if (existing.status !== 'RUNNING' || !existing.leaseExpiresAt || existing.leaseExpiresAt < now || !existing.claimedBy || existing.claimedBy.toString() !== userId) {
    throw buildLeaseConflictError(existing, userId, now);
  }
  assertWorkerIdMatches(existing.workerId, input.workerId);

  const userOid = toObjectId(userId, 'userId');
  const filter: Record<string, unknown> = {
    _id: existing._id,
    status: 'RUNNING',
    claimedBy: userOid,
    leaseExpiresAt: { $gte: now },
    // Guard against a stale worker completing a newer claim attempt.
    attempts: existing.attempts,
    workerId: existing.workerId,
  };

  const completed = await Task.findOneAndUpdate(
    filter,
    {
      $set: {
        status: 'COMPLETED',
        leaseExpiresAt: null,
        needsUnlock: true,
      },
      $push: buildExecutionLogPush('INFO', input.message ?? 'Task completed successfully', now),
    },
    { returnDocument: 'after' }
  );

  if (!completed) {
    const latest = await Task.findById(existing._id).exec();
    if (!latest) {
      throw new AppError(404, 'TASK_NOT_FOUND', 'Task not found');
    }
    throw buildLeaseConflictError(latest, userId, now, existing.attempts);
  }

  const unlockedDocs = await reconcileProjectReadiness(completed.projectId);
  return {
    task: toTaskView(completed),
    unlockedTasks: unlockedDocs.map(toTaskView),
  };
}

export async function failTask(
  taskId: string,
  userId: string,
  input: { message?: string; workerId?: string }
): Promise<{ task: TaskView; requeued: boolean }> {
  const taskOid = toObjectId(taskId, 'taskId');
  const initial = await Task.findById(taskOid);
  if (!initial) {
    throw new AppError(404, 'TASK_NOT_FOUND', 'Task not found');
  }
  let existing = initial;

  await assertProjectAccess(existing.projectId.toString(), userId, ['ADMIN', 'WORKER']);

  const initialNow = new Date();
  if (
    existing.status !== 'RUNNING' ||
    !existing.leaseExpiresAt ||
    existing.leaseExpiresAt < initialNow ||
    !existing.claimedBy ||
    existing.claimedBy.toString() !== userId
  ) {
    throw buildLeaseConflictError(existing, userId, initialNow);
  }
  assertWorkerIdMatches(existing.workerId, input.workerId);

  const userOid = toObjectId(userId, 'userId');

  // Re-evaluate once if `maxAttempts` changed concurrently so we never re-queue past the limit.
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const now = new Date();
    const shouldRetry = existing.attempts < existing.maxAttempts;
    const nextStatus: TaskStatus = shouldRetry ? 'READY' : 'FAILED';

    const filter: Record<string, unknown> = {
      _id: existing._id,
      status: 'RUNNING',
      claimedBy: userOid,
      leaseExpiresAt: { $gte: now },
      attempts: existing.attempts,
      maxAttempts: existing.maxAttempts,
      workerId: existing.workerId,
    };

    const reason = input.message ?? 'Task execution failed';
    const logMessage = shouldRetry
      ? `${reason} — re-queued to READY (attempt ${existing.attempts}/${existing.maxAttempts})`
      : `${reason} — max attempts reached (${existing.attempts}/${existing.maxAttempts}); marked FAILED`;
    const nextFields = shouldRetry
      ? { status: nextStatus, claimedBy: null, workerId: null, leaseExpiresAt: null }
      : { status: nextStatus, leaseExpiresAt: null };

    const updated = await Task.findOneAndUpdate(
      filter,
      {
        $set: nextFields,
        $push: buildExecutionLogPush(shouldRetry ? 'WARN' : 'ERROR', logMessage, now),
      },
      { returnDocument: 'after' }
    );

    if (updated) {
      return {
        task: toTaskView(updated),
        requeued: shouldRetry,
      };
    }

    const latest = await Task.findById(existing._id).exec();
    if (!latest) {
      throw new AppError(404, 'TASK_NOT_FOUND', 'Task not found');
    }

    const onlyMaxAttemptsChanged =
      latest.status === 'RUNNING' &&
      latest.claimedBy?.toString() === userId &&
      latest.leaseExpiresAt !== null &&
      latest.leaseExpiresAt >= now &&
      latest.attempts === existing.attempts &&
      latest.workerId === existing.workerId &&
      latest.maxAttempts !== existing.maxAttempts;

    if (onlyMaxAttemptsChanged) {
      if (attempt === 0) {
        existing = latest;
        continue;
      }
      break;
    }

    throw buildLeaseConflictError(latest, userId, now, existing.attempts);
  }

  throw new AppError(
    409,
    'TASK_STATE_CHANGED',
    'Task retry limit changed concurrently; please retry'
  );
}

export async function retryFailedTask(taskId: string, userId: string): Promise<TaskView> {
  const existing = await Task.findById(toObjectId(taskId, 'taskId'));
  if (!existing) {
    throw new AppError(404, 'TASK_NOT_FOUND', 'Task not found');
  }

  await assertProjectAccess(existing.projectId.toString(), userId, ['ADMIN', 'MEMBER']);

  return withProjectGraphLock(existing.projectId, async (ctx) => {
    const latest = await Task.findOne({ _id: existing._id, projectId: existing.projectId });
    if (!latest) {
      throw new AppError(404, 'TASK_NOT_FOUND', 'Task not found');
    }

    const { statusById } = await loadProjectDagRefs(latest.projectId.toString());
    const depIds = latest.dependsOn.map((d) => d.toString());
    const nextStatus: TaskStatus = areDependenciesCompleted(statusById, depIds)
      ? 'READY'
      : 'PENDING';

    ctx.assertStillHeld();
    const retried = await Task.findOneAndUpdate(
      { _id: latest._id, projectId: latest.projectId, status: 'FAILED' },
      {
        $set: {
          status: nextStatus,
          attempts: 0,
          claimedBy: null,
          workerId: null,
          leaseExpiresAt: null,
          needsUnlock: false,
        },
        $push: buildExecutionLogPush(
          'INFO',
          `Manually reset from FAILED to ${nextStatus} with attempts reset to 0`
        ),
      },
      { returnDocument: 'after' }
    );

    if (!retried) {
      throw new AppError(409, 'INVALID_TASK_STATE', 'Only FAILED tasks can be manually retried');
    }

    return toTaskView(retried);
  });
}

/**
 * Transitions expired RUNNING leases whose attempts are exhausted to FAILED and
 * reconciles any durable `needsUnlock: true` completed tasks left by crashed handlers.
 */
export async function recoverExpiredLeases(
  projectId: string,
  userId: string
): Promise<{ failedCount: number; unlockedCount: number }> {
  await assertProjectAccess(projectId, userId, ['ADMIN', 'WORKER']);

  const projectOid = toObjectId(projectId, 'projectId');
  const now = new Date();
  const result = await Task.updateMany(
    {
      projectId: projectOid,
      status: 'RUNNING',
      leaseExpiresAt: { $lt: now },
      $expr: { $gte: ['$attempts', '$maxAttempts'] },
    },
    {
      $set: {
        status: 'FAILED',
        leaseExpiresAt: null,
      },
      $push: buildExecutionLogPush(
        'ERROR',
        'Lease expired with no remaining attempts; marked FAILED by recovery sweep',
        now
      ),
    }
  );

  const unlocked = await reconcileProjectReadiness(projectOid);
  return { failedCount: result.modifiedCount, unlockedCount: unlocked.length };
}
