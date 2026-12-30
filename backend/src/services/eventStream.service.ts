import { randomUUID } from 'node:crypto';
import type { Response } from 'express';
import { supportsReplicaSetFeatures } from '../config/db.js';
import { env } from '../config/env.js';
import { Task } from '../models/task.model.js';
import { WorkerRegistration } from '../models/worker.model.js';
import { AppError } from '../utils/errors.js';
import { logger } from '../utils/logger.js';

export type ProjectStreamEventType =
  | 'connected'
  | 'task_updated'
  | 'worker_updated';

export interface ProjectStreamEvent {
  id: string;
  type: ProjectStreamEventType;
  projectId: string | null;
  timestamp: string;
  mode: 'change_stream' | 'polling';
  data: Record<string, unknown>;
}

interface SseClient {
  id: string;
  projectId: string;
  res: Response;
}

const clients = new Map<string, SseClient>();
let taskStream: ReturnType<typeof Task.watch> | null = null;
let workerStream: ReturnType<typeof WorkerRegistration.watch> | null = null;
let streamMode: 'change_stream' | 'polling' = 'polling';
let initPromise: Promise<void> | null = null;
let heartbeatTimer: NodeJS.Timeout | null = null;
let eventSeq = 0;

function writeSseEvent(res: Response, event: ProjectStreamEvent): void {
  res.write(`id: ${event.id}\n`);
  res.write(`event: ${event.type}\n`);
  res.write(`data: ${JSON.stringify(event)}\n\n`);
}

function broadcast(event: ProjectStreamEvent): void {
  for (const client of clients.values()) {
    if (event.projectId !== null && client.projectId !== event.projectId) {
      continue;
    }
    try {
      writeSseEvent(client.res, event);
    } catch {
      clients.delete(client.id);
    }
  }
}

function ensureHeartbeat(): void {
  if (heartbeatTimer) {
    return;
  }
  heartbeatTimer = setInterval(() => {
    for (const [id, client] of clients.entries()) {
      try {
        client.res.write(': ping\n\n');
      } catch {
        clients.delete(id);
      }
    }
    if (clients.size === 0 && heartbeatTimer) {
      clearInterval(heartbeatTimer);
      heartbeatTimer = null;
    }
  }, 15_000);
  heartbeatTimer.unref();
}

async function startSharedChangeStreams(): Promise<void> {
  if (taskStream || workerStream) {
    return;
  }
  const hasReplicaSet = await supportsReplicaSetFeatures();
  if (!hasReplicaSet) {
    streamMode = 'polling';
    return;
  }

  try {
    taskStream = Task.watch(
      [
        {
          $match: {
            operationType: { $in: ['insert', 'update', 'replace', 'delete'] },
          },
        },
      ],
      { fullDocument: 'updateLookup' }
    );

    taskStream.on('change', (change) => {
      const fullDoc =
        'fullDocument' in change && change.fullDocument
          ? (change.fullDocument as {
              _id?: { toString(): string };
              projectId?: { toString(): string };
              status?: string;
              workerId?: string | null;
              progress?: number;
              progressMessage?: string | null;
              attempts?: number;
            })
          : null;

      eventSeq += 1;
      broadcast({
        id: `${eventSeq}`,
        type: 'task_updated',
        projectId: fullDoc?.projectId ? fullDoc.projectId.toString() : null,
        timestamp: new Date().toISOString(),
        mode: 'change_stream',
        data: {
          operation: change.operationType,
          taskId: fullDoc?._id ? fullDoc._id.toString() : undefined,
          status: fullDoc?.status,
          workerId: fullDoc?.workerId ?? null,
          progress: fullDoc?.progress,
          progressMessage: fullDoc?.progressMessage ?? null,
          attempts: fullDoc?.attempts,
        },
      });
    });

    taskStream.on('error', (err: unknown) => {
      logger.warn('task_change_stream_error', { error: err });
      void stopEventStreams();
      streamMode = 'polling';
    });

    workerStream = WorkerRegistration.watch(
      [{ $match: { operationType: { $in: ['insert', 'update', 'replace', 'delete'] } } }],
      { fullDocument: 'updateLookup' }
    );

    workerStream.on('change', (change) => {
      const fullDoc =
        'fullDocument' in change && change.fullDocument
          ? (change.fullDocument as {
              workerId?: string;
              status?: string;
              activeCount?: number;
              completedCount?: number;
              failedCount?: number;
            })
          : null;

      eventSeq += 1;
      broadcast({
        id: `${eventSeq}`,
        type: 'worker_updated',
        projectId: null,
        timestamp: new Date().toISOString(),
        mode: 'change_stream',
        data: {
          operation: change.operationType,
          workerId: fullDoc?.workerId,
          status: fullDoc?.status,
          activeCount: fullDoc?.activeCount,
          completedCount: fullDoc?.completedCount,
          failedCount: fullDoc?.failedCount,
        },
      });
    });

    workerStream.on('error', (err: unknown) => {
      logger.warn('worker_change_stream_error', { error: err });
      void stopEventStreams();
      streamMode = 'polling';
    });

    streamMode = 'change_stream';
    logger.info('event_change_streams_started');
  } catch (err) {
    logger.warn('event_change_streams_unavailable', { error: err });
    await stopEventStreams();
    streamMode = 'polling';
  }
}

export async function ensureEventStreamInitialized(): Promise<'change_stream' | 'polling'> {
  if (!initPromise) {
    initPromise = startSharedChangeStreams().finally(() => {
      initPromise = null;
    });
  }
  await initPromise;
  return streamMode;
}

export async function stopEventStreams(): Promise<void> {
  if (heartbeatTimer) {
    clearInterval(heartbeatTimer);
    heartbeatTimer = null;
  }
  const t = taskStream;
  const w = workerStream;
  taskStream = null;
  workerStream = null;
  await Promise.all([
    t ? t.close().catch(() => undefined) : Promise.resolve(),
    w ? w.close().catch(() => undefined) : Promise.resolve(),
  ]);
}

export async function attachProjectSseClient(projectId: string, res: Response): Promise<() => void> {
  if (clients.size >= env.MAX_SSE_CONNECTIONS) {
    throw new AppError(
      429,
      'TOO_MANY_CONNECTIONS',
      'Live event stream capacity reached; please retry shortly'
    );
  }

  const mode = await ensureEventStreamInitialized();
  const id = randomUUID();

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();

  clients.set(id, { id, projectId, res });
  ensureHeartbeat();

  eventSeq += 1;
  writeSseEvent(res, {
    id: `${eventSeq}`,
    type: 'connected',
    projectId,
    timestamp: new Date().toISOString(),
    mode,
    data: { mode },
  });

  return () => {
    clients.delete(id);
    if (clients.size === 0 && heartbeatTimer) {
      clearInterval(heartbeatTimer);
      heartbeatTimer = null;
    }
  };
}
