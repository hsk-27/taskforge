import os from 'node:os';
import type { Types } from 'mongoose';
import { WorkerRegistration, type WorkerStatus } from '../models/worker.model.js';

const WORKER_RECORD_TTL_MS = 24 * 60 * 60_000;

export interface RegisterWorkerInput {
  workerId: string;
  concurrency: number;
  now?: Date;
}

export interface HeartbeatWorkerInput {
  workerId: string;
  status: WorkerStatus;
  activeTaskIds: Types.ObjectId[];
  activeProjectIds: Types.ObjectId[];
  completedCount: number;
  failedCount: number;
  now?: Date;
}

export async function registerWorker(input: RegisterWorkerInput): Promise<void> {
  const now = input.now ?? new Date();
  const expiresAt = new Date(now.getTime() + WORKER_RECORD_TTL_MS);

  await WorkerRegistration.findOneAndUpdate(
    { workerId: input.workerId },
    {
      $set: {
        status: 'ONLINE',
        hostname: os.hostname().slice(0, 120),
        pid: process.pid,
        concurrency: input.concurrency,
        activeCount: 0,
        activeTaskIds: [],
        activeProjectIds: [],
        completedCount: 0,
        failedCount: 0,
        startedAt: now,
        lastHeartbeatAt: now,
        stoppedAt: null,
        expiresAt,
      },
    },
    { upsert: true, returnDocument: 'after' }
  );
}

export async function heartbeatWorker(input: HeartbeatWorkerInput): Promise<void> {
  const now = input.now ?? new Date();
  const expiresAt = new Date(now.getTime() + WORKER_RECORD_TTL_MS);

  await WorkerRegistration.updateOne(
    { workerId: input.workerId },
    {
      $set: {
        status: input.status,
        activeCount: input.activeTaskIds.length,
        activeTaskIds: input.activeTaskIds,
        activeProjectIds: input.activeProjectIds,
        completedCount: input.completedCount,
        failedCount: input.failedCount,
        lastHeartbeatAt: now,
        ...(input.status === 'OFFLINE' ? { stoppedAt: now } : {}),
        expiresAt,
      },
    }
  );
}

export async function markWorkerOffline(
  workerId: string,
  completedCount: number,
  failedCount: number,
  now: Date = new Date()
): Promise<void> {
  const expiresAt = new Date(now.getTime() + WORKER_RECORD_TTL_MS);

  await WorkerRegistration.updateOne(
    { workerId },
    {
      $set: {
        status: 'OFFLINE',
        activeCount: 0,
        activeTaskIds: [],
        activeProjectIds: [],
        completedCount,
        failedCount,
        lastHeartbeatAt: now,
        stoppedAt: now,
        expiresAt,
      },
    }
  );
}
