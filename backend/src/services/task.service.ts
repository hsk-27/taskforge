import { validateHandlerInput } from '../handlers/handlerRegistry.js';
import { Project } from '../models/project.model.js';
import {
  Task,
  type IExecutionHistoryEntry,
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
import { claimTaskAtomically } from './taskClaim.service.js';
import { completeFencedTask, failFencedTask } from './taskExecution.service.js';
import {
  propagateTerminalFailures,
  replayFromFailedNode,
} from './taskFailurePropagation.service.js';
import {
  buildExecutionHistoryEntry,
  buildExecutionHistoryPush,
} from './taskLease.service.js';
import { runRecoverySweep, type RecoverySummary } from './taskRecovery.service.js';

export interface TaskView {
  id: string;
  projectId: string;
  title: string;
  description: string;
  status: TaskStatus;
  priority: number;
  dependsOn: string[];
  handlerType: string | null;
  inputPayload: Record<string, unknown> | null;
  outputResult: unknown;
  claimedBy: string | null;
  workerId: string | null;
  executionId: string | null;
  fencingGeneration: number;
  leaseExpiresAt: Date | null;
  startedAt: Date | null;
  completedAt: Date | null;
  failedAt: Date | null;
  lastHeartbeatAt: Date | null;
  nextRunAt: Date | null;
  failureReason: string | null;
  blockedByTaskId: string | null;
  blockedReason: string | null;
  progress: number;
  progressMessage: string | null;
  attempts: number;
  maxAttempts: number;
  executionLogs: IExecutionLog[];
  executionHistory: IExecutionHistoryEntry[];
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
    handlerType: task.handlerType ?? null,
    inputPayload: task.inputPayload ?? null,
    outputResult: task.outputResult ?? null,
    claimedBy: task.claimedBy ? task.claimedBy.toString() : null,
    workerId: task.workerId,
    executionId: task.executionId ?? null,
    fencingGeneration: task.fencingGeneration ?? 0,
    leaseExpiresAt: task.leaseExpiresAt,
    startedAt: task.startedAt ?? null,
    completedAt: task.completedAt ?? null,
    failedAt: task.failedAt ?? null,
    lastHeartbeatAt: task.lastHeartbeatAt ?? null,
    nextRunAt: task.nextRunAt ?? null,
    failureReason: task.failureReason ?? null,
    blockedByTaskId: task.blockedByTaskId ? task.blockedByTaskId.toString() : null,
    blockedReason: task.blockedReason ?? null,
    progress: task.progress ?? 0,
    progressMessage: task.progressMessage ?? null,
    attempts: task.attempts,
    maxAttempts: task.maxAttempts,
    executionLogs: task.executionLogs,
    executionHistory: task.executionHistory ?? [],
    createdAt: task.createdAt,
    updatedAt: task.updatedAt,
  };
}

async function loadProjectDagRefs(projectId: string): Promise<{
  refs: DagNodeRef[];
  statusById: Map<string, TaskStatus>;
  blockedByMap: Map<string, { rootId: TaskDocument['_id']; title: string }>;
}> {
  const tasks = await Task.find(
    { projectId: toObjectId(projectId, 'projectId') },
    { title: 1, dependsOn: 1, status: 1, blockedByTaskId: 1 }
  ).lean();

  const refs: DagNodeRef[] = [];
  const statusById = new Map<string, TaskStatus>();
  const blockedByMap = new Map<string, { rootId: TaskDocument['_id']; title: string }>();

  for (const task of tasks) {
    const id = task._id.toString();
    refs.push({
      id,
      dependsOn: task.dependsOn.map((d) => d.toString()),
      status: task.status,
    });
    statusById.set(id, task.status);
    if (task.status === 'FAILED') {
      blockedByMap.set(id, { rootId: task._id, title: task.title });
    } else if (task.status === 'BLOCKED') {
      blockedByMap.set(id, {
        rootId: task.blockedByTaskId ?? task._id,
        title: task.title,
      });
    }
  }

  return { refs, statusById, blockedByMap };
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
    query.sort === 'createdAt' ? { createdAt: 1 } : { priority: -1, createdAt: 1 };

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
    handlerType?: string | null;
    inputPayload?: Record<string, unknown> | null;
  }
): Promise<TaskView> {
  await assertProjectAccess(projectId, userId, ['ADMIN', 'MEMBER']);
  const handlerType = input.handlerType ?? null;
  const validatedInput = validateHandlerInput(handlerType, input.inputPayload);
  const projectOid = toObjectId(projectId, 'projectId');

  // Serialized under the project graph lock to enforce limits, DAG validity, and deletion safety.
  return withProjectGraphLock(
    projectOid,
    async (ctx) => {
      const { refs, statusById, blockedByMap } = await loadProjectDagRefs(projectId);
      if (refs.length >= MAX_TASKS_PER_PROJECT) {
        throw new AppError(
          400,
          'GRAPH_LIMIT_EXCEEDED',
          `Project has reached the maximum limit of ${MAX_TASKS_PER_PROJECT} tasks`,
          { maxTasksPerProject: MAX_TASKS_PER_PROJECT, actual: refs.length }
        );
      }

      const validatedDependsOn = validateDependencies(refs, '__new_task__', input.dependsOn);
      const blockingDepId = validatedDependsOn.find((depId) => {
        const status = statusById.get(depId);
        return status === 'FAILED' || status === 'BLOCKED';
      });
      const blockingInfo = blockingDepId ? blockedByMap.get(blockingDepId) : undefined;

      const initialStatus: TaskStatus = blockingInfo
        ? 'BLOCKED'
        : areDependenciesCompleted(statusById, validatedDependsOn)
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
        handlerType,
        inputPayload: validatedInput,
        blockedByTaskId: blockingInfo ? blockingInfo.rootId : null,
        blockedReason: blockingInfo
          ? `Blocked by failed prerequisite "${blockingInfo.title}"`
          : null,
        needsUnlock: false,
        needsPropagation: false,
        executionLogs: [
          {
            timestamp: new Date(),
            level: blockingInfo ? 'WARN' : 'INFO',
            message: blockingInfo
              ? `Task created as BLOCKED by failed prerequisite "${blockingInfo.title}"`
              : `Task created with initial status ${initialStatus}`,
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
    handlerType?: string | null;
    inputPayload?: Record<string, unknown> | null;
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

  const handlerConfigEdited =
    input.handlerType !== undefined || input.inputPayload !== undefined;

  if (handlerConfigEdited) {
    if (initialTask.status === 'RUNNING' || initialTask.status === 'COMPLETED') {
      throw new AppError(
        409,
        'INVALID_TASK_STATE',
        `Cannot modify handler configuration while task is ${initialTask.status}`
      );
    }
    const effectiveHandlerType =
      input.handlerType !== undefined ? input.handlerType : (initialTask.handlerType ?? null);
    const effectiveInputPayload =
      input.inputPayload !== undefined
        ? input.inputPayload
        : effectiveHandlerType === null
          ? null
          : (initialTask.inputPayload ?? {});

    const validatedInput = validateHandlerInput(effectiveHandlerType, effectiveInputPayload);
    setFields.handlerType = effectiveHandlerType;
    setFields.inputPayload = validatedInput;
  }

  // Non-topology edits do not need the project graph lock.
  if (input.dependsOn === undefined) {
    const filter: Record<string, unknown> = {
      _id: initialTask._id,
      projectId: initialTask.projectId,
    };
    if (handlerConfigEdited) {
      filter.status = { $in: ['PENDING', 'READY', 'FAILED', 'BLOCKED'] };
    }
    const updated = await Task.findOneAndUpdate(
      filter,
      { $set: setFields },
      { returnDocument: 'after' }
    );
    if (!updated) {
      if (handlerConfigEdited) {
        throw new AppError(
          409,
          'INVALID_TASK_STATE',
          'Task state changed concurrently and handler configuration could not be modified'
        );
      }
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

      if (handlerConfigEdited) {
        if (task.status === 'RUNNING' || task.status === 'COMPLETED') {
          throw new AppError(
            409,
            'INVALID_TASK_STATE',
            `Cannot modify handler configuration while task is ${task.status}`
          );
        }
        const effectiveHandlerType =
          input.handlerType !== undefined ? input.handlerType : (task.handlerType ?? null);
        const effectiveInputPayload =
          input.inputPayload !== undefined
            ? input.inputPayload
            : effectiveHandlerType === null
              ? null
              : (task.inputPayload ?? {});
        setFields.handlerType = effectiveHandlerType;
        setFields.inputPayload = validateHandlerInput(effectiveHandlerType, effectiveInputPayload);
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

        const { refs, statusById, blockedByMap } = await loadProjectDagRefs(
          task.projectId.toString()
        );
        const validatedDependsOn = validateDependencies(
          refs,
          task._id.toString(),
          requestedDependsOn
        );
        setFields.dependsOn = validatedDependsOn.map((id) => toObjectId(id, 'dependency taskId'));
        // Guard against a concurrent worker claiming the task while dependencies are edited.
        filter.status = { $in: ['PENDING', 'READY', 'FAILED', 'BLOCKED'] };

        if (task.status === 'PENDING' || task.status === 'READY' || task.status === 'BLOCKED') {
          const blockingDepId = validatedDependsOn.find((depId) => {
            const status = statusById.get(depId);
            return status === 'FAILED' || status === 'BLOCKED';
          });
          const blockingInfo = blockingDepId ? blockedByMap.get(blockingDepId) : undefined;
          const nextStatus: TaskStatus = blockingInfo
            ? 'BLOCKED'
            : areDependenciesCompleted(statusById, validatedDependsOn)
              ? 'READY'
              : 'PENDING';

          setFields.blockedByTaskId = blockingInfo ? blockingInfo.rootId : null;
          setFields.blockedReason = blockingInfo
            ? `Blocked by failed prerequisite "${blockingInfo.title}"`
            : null;
          if (nextStatus !== task.status) {
            setFields.status = nextStatus;
            update.$push = buildExecutionLogPush(
              blockingInfo ? 'WARN' : 'INFO',
              `Dependencies updated; status changed to ${nextStatus}`
            );
          }
        }
      } else if (handlerConfigEdited) {
        filter.status = { $in: ['PENDING', 'READY', 'FAILED', 'BLOCKED'] };
      }

      update.$set = setFields;
      ctx.assertStillHeld();
      const updated = await Task.findOneAndUpdate(filter, update, { returnDocument: 'after' });
      if (!updated) {
        throw new AppError(
          409,
          'INVALID_TASK_STATE',
          'Task state changed concurrently and could not be modified'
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
): Promise<{ unlockedTasks: TaskView[]; blockedTasks: TaskView[] }> {
  await assertProjectAccess(projectId, userId, ['ADMIN', 'MEMBER', 'WORKER']);
  const projectOid = toObjectId(projectId, 'projectId');
  const unlocked = await reconcileProjectReadiness(projectOid);
  const blocked = await propagateTerminalFailures(projectOid);
  return {
    unlockedTasks: unlocked.map(toTaskView),
    blockedTasks: blocked.map(toTaskView),
  };
}

/**
 * Atomically claims the highest-priority READY task (or a stale RUNNING lease
 * with remaining attempts) via the shared authoritative `claimTaskAtomically`.
 *
 * Manual API claims allow `executableOnly: false` so planning-only tasks can
 * still be claimed by authorized human/API operators, while standalone workers
 * strictly claim registered `handlerType` tasks.
 */
export async function claimNextJob(
  projectId: string,
  userId: string,
  input: { leaseDurationMs?: number; workerId?: string }
): Promise<TaskView | null> {
  await assertProjectAccess(projectId, userId, ['ADMIN', 'WORKER']);

  const projectOid = toObjectId(projectId, 'projectId');
  const userOid = toObjectId(userId, 'userId');

  const firstAttempt = await claimTaskAtomically({
    projectId: projectOid,
    claimedBy: userOid,
    workerId: input.workerId ?? null,
    leaseDurationMs: input.leaseDurationMs,
    executableOnly: false,
  });
  if (firstAttempt) {
    return toTaskView(firstAttempt.task);
  }

  const hasDirtyCompleted = await Task.exists({
    projectId: projectOid,
    status: 'COMPLETED',
    needsUnlock: true,
  });
  if (hasDirtyCompleted) {
    await reconcileProjectReadiness(projectOid);
    const recoveredAttempt = await claimTaskAtomically({
      projectId: projectOid,
      claimedBy: userOid,
      workerId: input.workerId ?? null,
      leaseDurationMs: input.leaseDurationMs,
      executableOnly: false,
    });
    if (recoveredAttempt) {
      return toTaskView(recoveredAttempt.task);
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
  const existing = await Task.findById(toObjectId(taskId, 'taskId')).select('+leaseToken');
  if (!existing) {
    throw new AppError(404, 'TASK_NOT_FOUND', 'Task not found');
  }

  await assertProjectAccess(existing.projectId.toString(), userId, ['ADMIN', 'WORKER']);

  const now = new Date();
  if (
    existing.status !== 'RUNNING' ||
    !existing.leaseExpiresAt ||
    existing.leaseExpiresAt < now ||
    !existing.claimedBy ||
    existing.claimedBy.toString() !== userId
  ) {
    throw buildLeaseConflictError(existing, userId, now);
  }
  assertWorkerIdMatches(existing.workerId, input.workerId);

  const userOid = toObjectId(userId, 'userId');
  try {
    const result = await completeFencedTask({
      ownership: {
        taskId: existing._id.toString(),
        workerId: existing.workerId,
        leaseToken: existing.leaseToken ?? null,
        fencingGeneration: existing.fencingGeneration ?? 0,
        claimedBy: userOid,
        expectedAttempts: existing.attempts,
      },
      message: input.message,
      now,
    });
    return {
      task: toTaskView(result.task),
      unlockedTasks: result.unlockedTasks.map(toTaskView),
    };
  } catch (err) {
    if (err instanceof AppError && err.code === 'LEASE_FENCED') {
      const latest = await Task.findById(existing._id).exec();
      if (!latest) {
        throw new AppError(404, 'TASK_NOT_FOUND', 'Task not found');
      }
      throw buildLeaseConflictError(latest, userId, now, existing.attempts);
    }
    throw err;
  }
}

export async function failTask(
  taskId: string,
  userId: string,
  input: { message?: string; workerId?: string }
): Promise<{ task: TaskView; requeued: boolean; blockedTasks: TaskView[] }> {
  const existing = await Task.findById(toObjectId(taskId, 'taskId')).select('+leaseToken');
  if (!existing) {
    throw new AppError(404, 'TASK_NOT_FOUND', 'Task not found');
  }

  await assertProjectAccess(existing.projectId.toString(), userId, ['ADMIN', 'WORKER']);

  const now = new Date();
  if (
    existing.status !== 'RUNNING' ||
    !existing.leaseExpiresAt ||
    existing.leaseExpiresAt < now ||
    !existing.claimedBy ||
    existing.claimedBy.toString() !== userId
  ) {
    throw buildLeaseConflictError(existing, userId, now);
  }
  assertWorkerIdMatches(existing.workerId, input.workerId);

  const userOid = toObjectId(userId, 'userId');
  try {
    const result = await failFencedTask({
      ownership: {
        taskId: existing._id.toString(),
        workerId: existing.workerId,
        leaseToken: existing.leaseToken ?? null,
        fencingGeneration: existing.fencingGeneration ?? 0,
        claimedBy: userOid,
        expectedAttempts: existing.attempts,
      },
      errorMessage: input.message ?? 'Task execution failed',
      // API manual fail keeps zero backoff so interactive callers and tests see immediate READY retry.
      baseDelayMs: 0,
      maxDelayMs: 0,
      jitterMs: 0,
      now,
    });
    return {
      task: toTaskView(result.task),
      requeued: result.requeued,
      blockedTasks: result.blockedTasks.map(toTaskView),
    };
  } catch (err) {
    if (err instanceof AppError && err.code === 'LEASE_FENCED') {
      const latest = await Task.findById(existing._id).exec();
      if (!latest) {
        throw new AppError(404, 'TASK_NOT_FOUND', 'Task not found');
      }
      throw buildLeaseConflictError(latest, userId, now, existing.attempts);
    }
    throw err;
  }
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

    const now = new Date();
    const historyEntry = buildExecutionHistoryEntry({
      executionId: latest.executionId ?? `manual-retry-${now.getTime()}`,
      attempt: latest.attempts,
      fencingGeneration: latest.fencingGeneration ?? 0,
      workerId: latest.workerId,
      status: 'REPLAYED',
      startedAt: latest.startedAt ?? null,
      finishedAt: now,
      errorMessage: 'Manual retry reset from FAILED',
    });

    ctx.assertStillHeld();
    const retried = await Task.findOneAndUpdate(
      { _id: latest._id, projectId: latest.projectId, status: 'FAILED' },
      {
        $set: {
          status: nextStatus,
          attempts: 0,
          claimedBy: null,
          workerId: null,
          leaseToken: null,
          leaseExpiresAt: null,
          executionId: null,
          startedAt: null,
          completedAt: null,
          failedAt: null,
          lastHeartbeatAt: null,
          nextRunAt: null,
          failureReason: null,
          blockedByTaskId: null,
          blockedReason: null,
          outputResult: null,
          progress: 0,
          progressMessage: null,
          needsUnlock: false,
          needsPropagation: false,
        },
        $push: {
          ...buildExecutionLogPush(
            'INFO',
            `Manually reset from FAILED to ${nextStatus} with attempts reset to 0`,
            now
          ),
          ...buildExecutionHistoryPush(historyEntry),
        },
      },
      { returnDocument: 'after' }
    );

    if (!retried) {
      throw new AppError(409, 'INVALID_TASK_STATE', 'Only FAILED tasks can be manually retried');
    }

    return toTaskView(retried);
  });
}

export async function replayTaskSubgraph(
  taskId: string,
  userId: string
): Promise<{ replayedTasks: TaskView[]; unlockedTasks: TaskView[] }> {
  const result = await replayFromFailedNode(taskId, userId);
  return {
    replayedTasks: result.replayedTasks.map(toTaskView),
    unlockedTasks: result.unlockedTasks.map(toTaskView),
  };
}

/**
 * Runs a bounded recovery sweep for the project: reaps expired RUNNING leases
 * (re-queuing with backoff or failing if attempts exhausted), resumes
 * `needsUnlock`/`needsPropagation` markers, and marks stale workers OFFLINE.
 */
export async function recoverExpiredLeases(
  projectId: string,
  userId: string
): Promise<RecoverySummary> {
  await assertProjectAccess(projectId, userId, ['ADMIN', 'WORKER']);
  const projectOid = toObjectId(projectId, 'projectId');
  return runRecoverySweep({ projectId: projectOid });
}
