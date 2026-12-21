import type { Types } from 'mongoose';
import { Task, type TaskDocument, type TaskStatus } from '../models/task.model.js';
import { AppError } from '../utils/errors.js';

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
  attempts: number;
  maxAttempts: number;
  claimedBy: string | null;
  workerId: string | null;
  leaseExpiresAt: Date | null;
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

const UNVISITED = 0;
const VISITING = 1;
const VISITED = 2;

/**
 * Validates that proposed dependencies exist within the project and introduce no cycle.
 * Uses standard 3-color DFS over the dependency graph (task -> prerequisite tasks).
 * Note: For single-node MongoDB without multi-document transactions, cycle validation
 * assumes writes to interdependent edges aren't racing concurrently across two tasks.
 */
export function validateDependencies(
  existingTasks: DagNodeRef[],
  targetTaskId: string,
  rawDependsOn: string[]
): string[] {
  const uniqueDependsOn = Array.from(new Set(rawDependsOn));
  const existingIds = new Set(existingTasks.map((t) => t.id));

  for (const depId of uniqueDependsOn) {
    if (depId === targetTaskId) {
      throw new AppError(
        400,
        'CYCLIC_DEPENDENCY',
        'A task cannot depend on itself',
        { cycle: [targetTaskId, targetTaskId] }
      );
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
  const stack: string[] = [];

  const dfs = (nodeId: string): void => {
    color.set(nodeId, VISITING);
    stack.push(nodeId);

    const deps = adjacency.get(nodeId) ?? [];
    for (const depId of deps) {
      const state = color.get(depId) ?? UNVISITED;
      if (state === VISITING) {
        const cycleStart = stack.indexOf(depId);
        const cycle = cycleStart >= 0 ? [...stack.slice(cycleStart), depId] : [nodeId, depId];
        throw new AppError(
          400,
          'CYCLIC_DEPENDENCY',
          'Task dependencies must form a directed acyclic graph (DAG); cycle detected',
          { cycle }
        );
      }
      if (state === UNVISITED) {
        dfs(depId);
      }
    }

    stack.pop();
    color.set(nodeId, VISITED);
  };

  for (const nodeId of adjacency.keys()) {
    if ((color.get(nodeId) ?? UNVISITED) === UNVISITED) {
      dfs(nodeId);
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
    return a.createdAt.getTime() - b.createdAt.getTime();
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
    for (const nextId of nextIds) {
      const nextLayer = Math.max(layerById.get(nextId) ?? 0, currentLayer + 1);
      layerById.set(nextId, nextLayer);

      const remaining = (inDegree.get(nextId) ?? 0) - 1;
      inDegree.set(nextId, remaining);
      if (remaining === 0) {
        queue.push(nextId);
      }
    }
    queue.sort(compareTasks);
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
      attempts: task.attempts,
      maxAttempts: task.maxAttempts,
      claimedBy: task.claimedBy ? task.claimedBy.toString() : null,
      workerId: task.workerId,
      leaseExpiresAt: task.leaseExpiresAt,
    };
  });

  return { nodes, edges, topologicalOrder, layers };
}

/**
 * Finds PENDING downstream tasks that depend on `completedTaskId` and atomically
 * transitions each to READY once all of its prerequisites are COMPLETED.
 */
export async function unlockDependentTasks(
  projectId: Types.ObjectId,
  completedTaskId: Types.ObjectId
): Promise<TaskDocument[]> {
  const candidates = await Task.find({
    projectId,
    dependsOn: completedTaskId,
    status: 'PENDING',
  });

  if (candidates.length === 0) {
    return [];
  }

  const prereqIdStrings = new Set<string>();
  for (const candidate of candidates) {
    for (const depId of candidate.dependsOn) {
      prereqIdStrings.add(depId.toString());
    }
  }

  const prereqTasks = await Task.find(
    { projectId, _id: { $in: Array.from(prereqIdStrings) } },
    { status: 1 }
  ).lean();

  const statusById = new Map<string, TaskStatus>(
    prereqTasks.map((t) => [t._id.toString(), t.status])
  );

  const unlocked: TaskDocument[] = [];
  const now = new Date();

  for (const candidate of candidates) {
    const depIds = candidate.dependsOn.map((d) => d.toString());
    if (!areDependenciesCompleted(statusById, depIds)) {
      continue;
    }

    // Conditional update prevents racing completions from overwriting a RUNNING task.
    const updated = await Task.findOneAndUpdate(
      { _id: candidate._id, status: 'PENDING' },
      {
        $set: { status: 'READY' },
        $push: {
          executionLogs: {
            $each: [
              {
                timestamp: now,
                level: 'INFO',
                message: 'All prerequisite tasks completed; transitioned to READY',
              },
            ],
            $slice: -MAX_EXECUTION_LOGS,
          },
        },
      },
      { returnDocument: 'after' }
    );

    if (updated) {
      unlocked.push(updated);
    }
  }

  return unlocked;
}
