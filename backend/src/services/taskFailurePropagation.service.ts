import type { Types } from 'mongoose';
import { Task, type TaskDocument, type TaskStatus } from '../models/task.model.js';
import { AppError } from '../utils/errors.js';
import { toObjectId } from '../utils/objectId.js';
import {
  buildExecutionLogPush,
  reconcileProjectReadiness,
  type DagNodeRef,
} from './dag.service.js';
import { withProjectGraphLock } from './graphLock.service.js';
import { assertProjectAccess } from './project.service.js';
import { buildExecutionHistoryEntry, buildExecutionHistoryPush } from './taskLease.service.js';

/**
 * Pure iterative traversal computing `rootTaskId` plus all transitive downstream
 * dependent task IDs. Independent branches and upstream prerequisites are excluded.
 */
export function computeReplaySubgraph(refs: DagNodeRef[], rootTaskId: string): Set<string> {
  const dependents = new Map<string, string[]>();
  for (const ref of refs) {
    for (const depId of ref.dependsOn) {
      const list = dependents.get(depId) ?? [];
      list.push(ref.id);
      dependents.set(depId, list);
    }
  }

  const subgraph = new Set<string>();
  const stack: string[] = [rootTaskId];

  while (stack.length > 0) {
    const current = stack.pop();
    if (current === undefined || subgraph.has(current)) {
      continue;
    }
    subgraph.add(current);
    const children = dependents.get(current) ?? [];
    for (const childId of children) {
      if (!subgraph.has(childId)) {
        stack.push(childId);
      }
    }
  }

  return subgraph;
}

/**
 * Iteratively propagates terminal FAILED status to downstream PENDING / READY
 * descendants by marking them BLOCKED.
 *
 * - Never touches independent branches or COMPLETED / RUNNING tasks.
 * - Uses the project graph lock for serialization across multiple workers.
 * - Clears `needsPropagation` only for tasks observed inside this snapshot so
 *   concurrent failures retain their durable recovery marker.
 */
export async function propagateTerminalFailures(
  projectId: Types.ObjectId
): Promise<TaskDocument[]> {
  return withProjectGraphLock(projectId, async (ctx) => {
    ctx.assertStillHeld();

    const tasks = await Task.find(
      { projectId },
      { title: 1, status: 1, dependsOn: 1, needsPropagation: 1, blockedByTaskId: 1 }
    ).lean();

    const byId = new Map<string, (typeof tasks)[number]>();
    const dependents = new Map<string, string[]>();
    const dirtyFailedIds: Types.ObjectId[] = [];
    const seeds: Array<{ id: string; rootFailedId: Types.ObjectId; rootTitle: string }> = [];

    for (const task of tasks) {
      const id = task._id.toString();
      byId.set(id, task);
      if (task.status === 'FAILED' && task.needsPropagation) {
        dirtyFailedIds.push(task._id);
      }
      if (task.status === 'FAILED') {
        seeds.push({ id, rootFailedId: task._id, rootTitle: task.title });
      }
      for (const depOid of task.dependsOn) {
        const depId = depOid.toString();
        const list = dependents.get(depId) ?? [];
        list.push(id);
        dependents.set(depId, list);
      }
    }

    const blockedTargets = new Map<string, { rootFailedId: Types.ObjectId; reason: string }>();
    const queue = seeds.map((s) => ({
      currentId: s.id,
      rootFailedId: s.rootFailedId,
      rootTitle: s.rootTitle,
    }));
    const visited = new Set<string>();

    while (queue.length > 0) {
      const item = queue.shift();
      if (!item) {
        break;
      }
      const children = dependents.get(item.currentId) ?? [];
      for (const childId of children) {
        if (visited.has(childId)) {
          continue;
        }
        visited.add(childId);
        const child = byId.get(childId);
        if (!child) {
          continue;
        }
        if (child.status === 'PENDING' || child.status === 'READY') {
          blockedTargets.set(childId, {
            rootFailedId: item.rootFailedId,
            reason: `Blocked by failed prerequisite "${item.rootTitle}"`,
          });
        }
        if (child.status === 'PENDING' || child.status === 'READY' || child.status === 'BLOCKED') {
          queue.push({
            currentId: childId,
            rootFailedId: item.rootFailedId,
            rootTitle: item.rootTitle,
          });
        }
      }
    }

    const blockedDocs: TaskDocument[] = [];
    const now = new Date();

    for (const [childId, info] of blockedTargets.entries()) {
      ctx.assertStillHeld();
      const updated = await Task.findOneAndUpdate(
        {
          _id: toObjectId(childId, 'taskId'),
          projectId,
          status: { $in: ['PENDING', 'READY'] },
        },
        {
          $set: {
            status: 'BLOCKED',
            blockedByTaskId: info.rootFailedId,
            blockedReason: info.reason,
            nextRunAt: null,
            progressMessage: info.reason,
          },
          $push: buildExecutionLogPush('WARN', info.reason, now),
        },
        { returnDocument: 'after' }
      );
      if (updated) {
        blockedDocs.push(updated);
      }
    }

    if (dirtyFailedIds.length > 0) {
      await Task.updateMany(
        { projectId, _id: { $in: dirtyFailedIds }, status: 'FAILED' },
        { $set: { needsPropagation: false } }
      );
    }

    return blockedDocs;
  });
}

/**
 * Replays a FAILED (or BLOCKED) task and its entire downstream subgraph while
 * leaving unaffected upstream and independent branches intact.
 *
 * Preserves executionHistory and leaves fencingGeneration monotonically rising
 * so any stale zombie worker from before replay remains rejected permanently.
 */
export async function replayFromFailedNode(
  taskId: string,
  userId: string
): Promise<{ replayedTasks: TaskDocument[]; unlockedTasks: TaskDocument[] }> {
  const initial = await Task.findById(toObjectId(taskId, 'taskId'));
  if (!initial) {
    throw new AppError(404, 'TASK_NOT_FOUND', 'Task not found');
  }

  await assertProjectAccess(initial.projectId.toString(), userId, ['ADMIN', 'MEMBER']);

  const replayedTasks = await withProjectGraphLock(initial.projectId, async (ctx) => {
    ctx.assertStillHeld();
    const tasks = await Task.find({ projectId: initial.projectId });
    const byId = new Map<string, TaskDocument>(tasks.map((t) => [t._id.toString(), t]));
    const root = byId.get(initial._id.toString());
    if (!root) {
      throw new AppError(404, 'TASK_NOT_FOUND', 'Task not found');
    }

    if (root.status !== 'FAILED' && root.status !== 'BLOCKED') {
      throw new AppError(
        409,
        'INVALID_TASK_STATE',
        `Replay is only supported from FAILED or BLOCKED tasks (current status: ${root.status})`
      );
    }

    const refs: DagNodeRef[] = tasks.map((t) => ({
      id: t._id.toString(),
      dependsOn: t.dependsOn.map((d) => d.toString()),
      status: t.status,
    }));
    const subgraphIds = computeReplaySubgraph(refs, root._id.toString());

    for (const id of subgraphIds) {
      const candidate = byId.get(id);
      if (candidate?.status === 'RUNNING') {
        throw new AppError(
          409,
          'TASK_RUNNING',
          `Cannot replay while downstream task "${candidate.title}" is currently RUNNING`
        );
      }
    }

    const now = new Date();
    const resetDocs: TaskDocument[] = [];
    for (const id of subgraphIds) {
      const target = byId.get(id);
      if (!target) {
        continue;
      }
      ctx.assertStillHeld();
      const historyEntry = buildExecutionHistoryEntry({
        executionId: target.executionId ?? `replay-${now.getTime()}`,
        attempt: target.attempts,
        fencingGeneration: target.fencingGeneration,
        workerId: target.workerId,
        status: 'REPLAYED',
        startedAt: target.startedAt,
        finishedAt: now,
        errorMessage: `Reset for replay from "${root.title}"`,
      });

      const updated = await Task.findOneAndUpdate(
        {
          _id: target._id,
          projectId: initial.projectId,
          status: { $ne: 'RUNNING' },
        },
        {
          $set: {
            status: 'PENDING' as TaskStatus,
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
            progressMessage: 'Queued for replay',
            needsUnlock: false,
            needsPropagation: false,
          },
          $push: {
            ...buildExecutionLogPush(
              'INFO',
              `Reset for replay from "${root.title}" (previous fencing generation ${target.fencingGeneration} preserved)`,
              now
            ),
            ...buildExecutionHistoryPush(historyEntry),
          },
        },
        { returnDocument: 'after' }
      );
      if (updated) {
        resetDocs.push(updated);
      }
    }

    return resetDocs;
  });

  // Reconcile readiness immediately so the root (or eligible subgraph tasks) become READY,
  // and re-propagate if any task inside the subgraph still depends on another FAILED branch.
  const unlockedTasks = await reconcileProjectReadiness(initial.projectId);
  await propagateTerminalFailures(initial.projectId);
  return { replayedTasks, unlockedTasks };
}
