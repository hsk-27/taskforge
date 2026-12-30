import type { Types } from 'mongoose';
import { Task, type TaskDocument, type TaskStatus } from '../models/task.model.js';
import { AppError } from '../utils/errors.js';
import { withProjectGraphLock } from './graphLock.service.js';

export interface DagNodeRef {
  id: string;
  dependsOn: string[];
  status: TaskStatus;
}

export interface DagNodeView {
  id: string;
  title: string;
  description: string;
  status: TaskStatus;
  priority: number;
  layer: number;
  dependsOn: string[];
  handlerType: string | null;
  attempts: number;
  maxAttempts: number;
  claimedBy: string | null;
  workerId: string | null;
  leaseExpiresAt: Date | null;
  lastHeartbeatAt: Date | null;
  startedAt: Date | null;
  completedAt: Date | null;
  failedAt: Date | null;
  nextRunAt: Date | null;
  fencingGeneration: number;
  progress: number;
  progressMessage: string | null;
  failureReason: string | null;
  blockedByTaskId: string | null;
  blockedReason: string | null;
}

export interface DagEdgeView {
  from: string;
  to: string;
}

export interface DagView {
  nodes: DagNodeView[];
  edges: DagEdgeView[];
  topologicalOrder: string[];
  layers: string[][];
}

export const MAX_EXECUTION_LOGS = 200;
export const MAX_TASKS_PER_PROJECT = 500;
export const MAX_DEPS_PER_TASK = 50;
export const MAX_GRAPH_DEPTH = 200;

/**
 * Shared MongoDB $push snippet that appends one execution log entry
 * while keeping the array capped at the latest MAX_EXECUTION_LOGS entries.
 */
export function buildExecutionLogPush(
  level: 'INFO' | 'WARN' | 'ERROR',
  message: string,
  timestamp: Date = new Date()
) {
  return {
    executionLogs: {
      $each: [{ timestamp, level, message }],
      $slice: -MAX_EXECUTION_LOGS,
    },
  };
}

const UNVISITED = 0;
const VISITING = 1;
const VISITED = 2;

/**
 * Validates that proposed dependencies exist within the project, stay within
 * configured graph bounds, and introduce no cycle.
 *
 * Uses an iterative 3-color DFS (no recursion) to eliminate call-stack overflow
 * risk on deep chains. Callers must hold `withProjectGraphLock(projectId)` when
 * persisting the validated change so concurrent opposing mutations cannot create
 * a write-skew cycle.
 */
export function validateDependencies(
  existingTasks: DagNodeRef[],
  targetTaskId: string,
  rawDependsOn: string[]
): string[] {
  const uniqueDependsOn = Array.from(new Set(rawDependsOn));
  if (uniqueDependsOn.length > MAX_DEPS_PER_TASK) {
    throw new AppError(
      400,
      'GRAPH_LIMIT_EXCEEDED',
      `A task cannot have more than ${MAX_DEPS_PER_TASK} dependencies`,
      { maxDependenciesPerTask: MAX_DEPS_PER_TASK, actual: uniqueDependsOn.length }
    );
  }

  const existingIds = new Set(existingTasks.map((t) => t.id));
  for (const depId of uniqueDependsOn) {
    if (depId === targetTaskId) {
      throw new AppError(400, 'CYCLIC_DEPENDENCY', 'A task cannot depend on itself', {
        cycle: [targetTaskId, targetTaskId],
      });
    }
    if (!existingIds.has(depId)) {
      throw new AppError(
        400,
        'INVALID_DEPENDENCY',
        `Dependency task "${depId}" does not exist in this project`
      );
    }
  }

  const adjacency = new Map<string, string[]>();
  for (const task of existingTasks) {
    adjacency.set(task.id, task.dependsOn);
  }
  adjacency.set(targetTaskId, uniqueDependsOn);

  const color = new Map<string, number>();
  const depthMemo = new Map<string, number>();
  const pathStack: string[] = [];

  for (const startId of adjacency.keys()) {
    if ((color.get(startId) ?? UNVISITED) !== UNVISITED) {
      continue;
    }

    const frames: Array<{ nodeId: string; nextIdx: number }> = [{ nodeId: startId, nextIdx: 0 }];
    color.set(startId, VISITING);
    pathStack.push(startId);

    while (frames.length > 0) {
      const frame = frames[frames.length - 1];
      if (!frame) {
        break;
      }

      const deps = adjacency.get(frame.nodeId) ?? [];
      if (frame.nextIdx < deps.length) {
        const depId = deps[frame.nextIdx];
        frame.nextIdx += 1;
        if (depId === undefined) {
          continue;
        }
        const state = color.get(depId) ?? UNVISITED;
        if (state === VISITING) {
          const cycleStart = pathStack.indexOf(depId);
          const cycle =
            cycleStart >= 0 ? [...pathStack.slice(cycleStart), depId] : [frame.nodeId, depId];
          throw new AppError(
            400,
            'CYCLIC_DEPENDENCY',
            'Task dependencies must form a directed acyclic graph (DAG); cycle detected',
            { cycle }
          );
        }
        if (state === UNVISITED) {
          color.set(depId, VISITING);
          pathStack.push(depId);
          frames.push({ nodeId: depId, nextIdx: 0 });
        }
      } else {
        let maxDepDepth = 0;
        for (const depId of deps) {
          maxDepDepth = Math.max(maxDepDepth, depthMemo.get(depId) ?? 0);
        }
        const nodeDepth = deps.length === 0 ? 0 : maxDepDepth + 1;
        if (nodeDepth > MAX_GRAPH_DEPTH) {
          throw new AppError(
            400,
            'GRAPH_LIMIT_EXCEEDED',
            `Dependency chain exceeds maximum allowed depth of ${MAX_GRAPH_DEPTH}`,
            { maxGraphDepth: MAX_GRAPH_DEPTH, actualDepth: nodeDepth }
          );
        }
        depthMemo.set(frame.nodeId, nodeDepth);
        color.set(frame.nodeId, VISITED);
        pathStack.pop();
        frames.pop();
      }
    }
  }

  return uniqueDependsOn;
}

export function areDependenciesCompleted(
  statusById: Map<string, TaskStatus>,
  dependsOnIds: string[]
): boolean {
  return dependsOnIds.every((depId) => statusById.get(depId) === 'COMPLETED');
}

/**
 * Computes topological execution order and dependency layers via Kahn's algorithm.
 * Ties are ordered by higher priority first, then earlier creation time (FIFO).
 */
export function buildDagView(tasks: TaskDocument[]): DagView {
  const taskById = new Map<string, TaskDocument>();
  const inDegree = new Map<string, number>();
  const dependents = new Map<string, string[]>();
  const edges: DagEdgeView[] = [];

  for (const task of tasks) {
    const id = task._id.toString();
    taskById.set(id, task);
    inDegree.set(id, 0);
    dependents.set(id, []);
  }

  for (const task of tasks) {
    const toId = task._id.toString();
    for (const depOid of task.dependsOn) {
      const fromId = depOid.toString();
      if (!taskById.has(fromId)) {
        continue;
      }
      edges.push({ from: fromId, to: toId });
      inDegree.set(toId, (inDegree.get(toId) ?? 0) + 1);
      const list = dependents.get(fromId);
      if (list) {
        list.push(toId);
      }
    }
  }

  const compareTasks = (aId: string, bId: string): number => {
    const a = taskById.get(aId);
    const b = taskById.get(bId);
    if (!a || !b) {
      return 0;
    }
    if (b.priority !== a.priority) {
      return b.priority - a.priority;
    }
    const timeDiff = a.createdAt.getTime() - b.createdAt.getTime();
    if (timeDiff !== 0) {
      return timeDiff;
    }
    return aId.localeCompare(bId);
  };

  const layerById = new Map<string, number>();
  const queue: string[] = [];

  for (const [id, degree] of inDegree.entries()) {
    if (degree === 0) {
      queue.push(id);
      layerById.set(id, 0);
    }
  }
  queue.sort(compareTasks);

  const topologicalOrder: string[] = [];

  while (queue.length > 0) {
    const currentId = queue.shift();
    if (currentId === undefined) {
      break;
    }
    topologicalOrder.push(currentId);
    const currentLayer = layerById.get(currentId) ?? 0;

    const nextIds = dependents.get(currentId) ?? [];
    let added = false;
    for (const nextId of nextIds) {
      const nextLayer = Math.max(layerById.get(nextId) ?? 0, currentLayer + 1);
      layerById.set(nextId, nextLayer);

      const remaining = (inDegree.get(nextId) ?? 0) - 1;
      inDegree.set(nextId, remaining);
      if (remaining === 0) {
        queue.push(nextId);
        added = true;
      }
    }
    if (added && queue.length > 1) {
      queue.sort(compareTasks);
    }
  }

  if (topologicalOrder.length !== tasks.length) {
    throw new AppError(
      500,
      'DAG_CORRUPTED',
      'Stored tasks contain a cycle and cannot be topologically sorted'
    );
  }

  const layers: string[][] = [];
  const nodes: DagNodeView[] = topologicalOrder.map((id) => {
    const task = taskById.get(id);
    if (!task) {
      throw new AppError(500, 'DAG_CORRUPTED', `Task "${id}" missing from DAG map`);
    }
    const layer = layerById.get(id) ?? 0;
    let bucket = layers[layer];
    if (!bucket) {
      bucket = [];
      layers[layer] = bucket;
    }
    bucket.push(id);

    return {
      id,
      title: task.title,
      description: task.description,
      status: task.status,
      priority: task.priority,
      layer,
      dependsOn: task.dependsOn.map((d) => d.toString()),
      handlerType: task.handlerType ?? null,
      attempts: task.attempts,
      maxAttempts: task.maxAttempts,
      claimedBy: task.claimedBy ? task.claimedBy.toString() : null,
      workerId: task.workerId,
      leaseExpiresAt: task.leaseExpiresAt,
      lastHeartbeatAt: task.lastHeartbeatAt ?? null,
      startedAt: task.startedAt ?? null,
      completedAt: task.completedAt ?? null,
      failedAt: task.failedAt ?? null,
      nextRunAt: task.nextRunAt ?? null,
      fencingGeneration: task.fencingGeneration ?? 0,
      progress: task.progress ?? 0,
      progressMessage: task.progressMessage ?? null,
      failureReason: task.failureReason ?? null,
      blockedByTaskId: task.blockedByTaskId ? task.blockedByTaskId.toString() : null,
      blockedReason: task.blockedReason ?? null,
    };
  });

  return { nodes, edges, topologicalOrder, layers };
}

/**
 * Authoritatively reconciles readiness for all PENDING tasks in a project under
 * the project's distributed MongoDB graph lock.
 *
 * - Because readiness checks and dependency mutations share the same project lock,
 *   concurrent prerequisite completions and dependency edits cannot lose an unlock.
 * - Completed tasks carry a durable `needsUnlock: true` marker set atomically when
 *   completing; if a process crashes before reconciling, subsequent calls to
 *   `reconcileProjectReadiness`, `recoverExpiredLeases`, or `claimNextJob` recover it.
 */
export async function reconcileProjectReadiness(projectId: Types.ObjectId): Promise<TaskDocument[]> {
  return withProjectGraphLock(projectId, async (ctx) => {
    ctx.assertStillHeld();

    const tasks = await Task.find(
      { projectId },
      { status: 1, dependsOn: 1, needsUnlock: 1 }
    ).lean();

    const statusById = new Map<string, TaskStatus>();
    const dirtyCompletedIds: Types.ObjectId[] = [];
    const pendingCandidates: Array<{ _id: Types.ObjectId; depIds: string[] }> = [];

    for (const task of tasks) {
      statusById.set(task._id.toString(), task.status);
      if (task.status === 'COMPLETED' && task.needsUnlock) {
        dirtyCompletedIds.push(task._id);
      }
      if (task.status === 'PENDING') {
        pendingCandidates.push({
          _id: task._id,
          depIds: task.dependsOn.map((d) => d.toString()),
        });
      }
    }

    const unlocked: TaskDocument[] = [];
    const now = new Date();

    for (const candidate of pendingCandidates) {
      if (!areDependenciesCompleted(statusById, candidate.depIds)) {
        continue;
      }

      ctx.assertStillHeld();
      const updated = await Task.findOneAndUpdate(
        { _id: candidate._id, projectId, status: 'PENDING' },
        {
          $set: { status: 'READY' },
          $push: buildExecutionLogPush(
            'INFO',
            'All prerequisite tasks completed; transitioned to READY',
            now
          ),
        },
        { returnDocument: 'after' }
      );

      if (updated) {
        unlocked.push(updated);
      }
    }

    // Clear only the dirty markers that were visible in this pass so a task completed
    // concurrently during this loop retains its durable marker for the next pass.
    if (dirtyCompletedIds.length > 0) {
      await Task.updateMany(
        { projectId, _id: { $in: dirtyCompletedIds }, status: 'COMPLETED' },
        { $set: { needsUnlock: false } }
      );
    }

    return unlocked;
  });
}
