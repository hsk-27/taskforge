import { randomUUID } from 'node:crypto';
import os from 'node:os';
import type { Types } from 'mongoose';
import { supportsReplicaSetFeatures } from '../config/db.js';
import { env } from '../config/env.js';
import { getRegisteredHandler, validateHandlerInput, validateHandlerOutput } from '../handlers/handlerRegistry.js';
import type { UpstreamTaskResult } from '../handlers/types.js';
import { Task, type TaskDocument } from '../models/task.model.js';
import { logger } from '../utils/logger.js';
import { claimTaskAtomically, type ClaimedTaskRecord } from '../services/taskClaim.service.js';
import { completeFencedTask, failFencedTask } from '../services/taskExecution.service.js';
import {
  appendFencedTaskLog,
  releaseTaskLeaseOnShutdown,
  renewTaskLease,
  updateTaskProgress,
  type LeaseOwnership,
} from '../services/taskLease.service.js';
import { runRecoverySweep } from '../services/taskRecovery.service.js';
import { heartbeatWorker, markWorkerOffline, registerWorker } from './workerRegistry.js';

export interface WorkerRuntimeOptions {
  workerId?: string;
  projectId?: Types.ObjectId;
  concurrency?: number;
  leaseDurationMs?: number;
  heartbeatIntervalMs?: number;
  pollIntervalMs?: number;
  maxPollBackoffMs?: number;
  recoveryIntervalMs?: number;
  shutdownGraceMs?: number;
  enableChangeStream?: boolean;
}

interface ActiveExecution {
  taskId: string;
  projectId: Types.ObjectId;
  taskOid: Types.ObjectId;
  ownership: LeaseOwnership;
  executionId: string;
  attempt: number;
  startedAt: Date | null;
  abortController: AbortController;
  leaseLost: boolean;
  heartbeatTimer: NodeJS.Timeout;
  promise: Promise<void>;
}

function defaultWorkerId(): string {
  const shortHost = os.hostname().replace(/[^A-Za-z0-9_-]/g, '').slice(0, 24) || 'node';
  return `worker-${shortHost}-${process.pid}-${randomUUID().slice(0, 6)}`;
}

async function loadUpstreamResults(task: TaskDocument): Promise<UpstreamTaskResult[]> {
  if (task.dependsOn.length === 0) {
    return [];
  }

  // Strictly scoped to the same project and only COMPLETED dependencies.
  const deps = await Task.find(
    {
      _id: { $in: task.dependsOn },
      projectId: task.projectId,
    },
    {
      title: 1,
      status: 1,
      handlerType: 1,
      executionId: 1,
      outputResult: 1,
    }
  ).lean();

  if (deps.length !== task.dependsOn.length) {
    throw new Error('One or more upstream dependencies are missing in the same project');
  }

  for (const dep of deps) {
    if (dep.status !== 'COMPLETED') {
      throw new Error(`Upstream dependency "${dep.title}" is not COMPLETED (status: ${dep.status})`);
    }
  }

  const depOrder = new Map(task.dependsOn.map((id, idx) => [id.toString(), idx]));
  return deps
    .slice()
    .sort((a, b) => (depOrder.get(a._id.toString()) ?? 0) - (depOrder.get(b._id.toString()) ?? 0))
    .map((dep) => ({
      taskId: dep._id.toString(),
      title: dep.title,
      handlerType: dep.handlerType ?? null,
      executionId: dep.executionId ?? null,
      output: dep.outputResult ?? null,
    }));
}

export class WorkerRuntime {
  public readonly workerId: string;
  private readonly projectId?: Types.ObjectId;
  private readonly concurrency: number;
  private readonly leaseDurationMs: number;
  private readonly heartbeatIntervalMs: number;
  private readonly pollIntervalMs: number;
  private readonly maxPollBackoffMs: number;
  private readonly recoveryIntervalMs: number;
  private readonly shutdownGraceMs: number;
  private readonly enableChangeStream: boolean;

  private readonly active = new Map<string, ActiveExecution>();
  private completedCount = 0;
  private failedCount = 0;
  private running = false;
  private shuttingDown = false;
  private pollTimer: NodeJS.Timeout | null = null;
  private workerHeartbeatTimer: NodeJS.Timeout | null = null;
  private recoveryTimer: NodeJS.Timeout | null = null;
  private changeStream: ReturnType<typeof Task.watch> | null = null;
  private wakePending = false;
  private idleStreak = 0;
  private claimLoopActive = false;

  constructor(options: WorkerRuntimeOptions = {}) {
    this.workerId = options.workerId ?? env.WORKER_ID ?? defaultWorkerId();
    this.projectId = options.projectId;
    this.concurrency = options.concurrency ?? env.WORKER_CONCURRENCY;
    this.leaseDurationMs = options.leaseDurationMs ?? env.DEFAULT_LEASE_DURATION_MS;
    this.heartbeatIntervalMs =
      options.heartbeatIntervalMs ??
      Math.max(200, Math.min(env.WORKER_HEARTBEAT_INTERVAL_MS, Math.floor(this.leaseDurationMs / 3)));
    this.pollIntervalMs = options.pollIntervalMs ?? env.WORKER_POLL_INTERVAL_MS;
    this.maxPollBackoffMs = Math.max(
      this.pollIntervalMs,
      options.maxPollBackoffMs ?? env.WORKER_MAX_POLL_BACKOFF_MS
    );
    this.recoveryIntervalMs = options.recoveryIntervalMs ?? env.WORKER_RECOVERY_INTERVAL_MS;
    this.shutdownGraceMs = options.shutdownGraceMs ?? env.SHUTDOWN_GRACE_MS;
    this.enableChangeStream = options.enableChangeStream ?? true;
  }

  public getActiveCount(): number {
    return this.active.size;
  }

  public getStats() {
    return {
      workerId: this.workerId,
      activeCount: this.active.size,
      completedCount: this.completedCount,
      failedCount: this.failedCount,
      shuttingDown: this.shuttingDown,
    };
  }

  public async start(): Promise<void> {
    if (this.running) {
      return;
    }
    this.running = true;
    this.shuttingDown = false;

    await registerWorker({ workerId: this.workerId, concurrency: this.concurrency });
    logger.info('worker_started', {
      workerId: this.workerId,
      concurrency: this.concurrency,
      leaseDurationMs: this.leaseDurationMs,
      heartbeatIntervalMs: this.heartbeatIntervalMs,
      pollIntervalMs: this.pollIntervalMs,
    });

    this.workerHeartbeatTimer = setInterval(() => {
      void this.emitWorkerHeartbeat();
    }, Math.max(500, Math.floor(env.WORKER_STALE_MS / 3)));
    this.workerHeartbeatTimer.unref();

    this.recoveryTimer = setInterval(() => {
      if (this.shuttingDown) {
        return;
      }
      void runRecoverySweep({ projectId: this.projectId })
        .then((summary) => {
          if (
            summary.requeuedCount > 0 ||
            summary.failedCount > 0 ||
            summary.unlockedCount > 0 ||
            summary.blockedCount > 0 ||
            summary.staleWorkersMarkedOffline > 0
          ) {
            logger.info('worker_recovery_sweep', { workerId: this.workerId, ...summary });
            this.triggerWake();
          }
        })
        .catch((err: unknown) => {
          logger.warn('worker_recovery_error', { workerId: this.workerId, error: err });
        });
    }, this.recoveryIntervalMs);
    this.recoveryTimer.unref();

    if (this.enableChangeStream) {
      void this.attachWakeChangeStream();
    }

    // Immediate initial recovery + claim pass.
    await runRecoverySweep({ projectId: this.projectId }).catch((err: unknown) => {
      logger.warn('worker_initial_recovery_error', { workerId: this.workerId, error: err });
    });
    this.triggerWake();
  }

  private async attachWakeChangeStream(): Promise<void> {
    const ok = await supportsReplicaSetFeatures();
    if (!ok || this.shuttingDown) {
      return;
    }
    try {
      this.changeStream = Task.watch(
        [
          {
            $match: {
              operationType: { $in: ['insert', 'update', 'replace'] },
              'fullDocument.status': 'READY',
            },
          },
        ],
        { fullDocument: 'updateLookup' }
      );
      this.changeStream.on('change', () => {
        this.idleStreak = 0;
        this.triggerWake();
      });
      this.changeStream.on('error', (err: unknown) => {
        logger.warn('worker_change_stream_fallback', { workerId: this.workerId, error: err });
        const stream = this.changeStream;
        this.changeStream = null;
        void stream?.close().catch(() => undefined);
      });
      logger.info('worker_change_stream_attached', { workerId: this.workerId });
    } catch (err) {
      logger.warn('worker_change_stream_unavailable', { workerId: this.workerId, error: err });
      this.changeStream = null;
    }
  }

  private async emitWorkerHeartbeat(): Promise<void> {
    const activeEntries = Array.from(this.active.values());
    const activeTaskIds = activeEntries.map((a) => a.taskOid);
    const projectMap = new Map<string, Types.ObjectId>();
    for (const entry of activeEntries) {
      projectMap.set(entry.projectId.toString(), entry.projectId);
    }
    const activeProjectIds = Array.from(projectMap.values());

    await heartbeatWorker({
      workerId: this.workerId,
      status: this.shuttingDown ? 'SHUTTING_DOWN' : 'ONLINE',
      activeTaskIds,
      activeProjectIds,
      completedCount: this.completedCount,
      failedCount: this.failedCount,
    }).catch((err: unknown) => {
      logger.warn('worker_presence_heartbeat_failed', { workerId: this.workerId, error: err });
    });
  }

  private schedulePoll(delayMs: number): void {
    if (this.shuttingDown || !this.running) {
      return;
    }
    if (this.pollTimer) {
      clearTimeout(this.pollTimer);
    }
    this.pollTimer = setTimeout(() => {
      this.pollTimer = null;
      this.triggerWake();
    }, delayMs);
    this.pollTimer.unref();
  }

  public triggerWake(): void {
    if (this.shuttingDown || !this.running) {
      return;
    }
    if (this.claimLoopActive) {
      this.wakePending = true;
      return;
    }
    void this.drainClaims();
  }

  private async drainClaims(): Promise<void> {
    this.claimLoopActive = true;
    try {
      while (!this.shuttingDown && this.running && this.active.size < this.concurrency) {
        this.wakePending = false;
        const claimed = await claimTaskAtomically({
          projectId: this.projectId,
          workerId: this.workerId,
          leaseDurationMs: this.leaseDurationMs,
          executableOnly: true,
        });

        if (!claimed) {
          this.idleStreak = Math.min(this.idleStreak + 1, 6);
          break;
        }

        this.idleStreak = 0;
        this.launchExecution(claimed);
      }
    } catch (err) {
      logger.warn('worker_claim_loop_error', { workerId: this.workerId, error: err });
    } finally {
      this.claimLoopActive = false;
      if (this.shuttingDown || !this.running) {
        return;
      }
      if (this.wakePending && this.active.size < this.concurrency) {
        this.triggerWake();
        return;
      }
      const nextDelay = Math.min(
        this.maxPollBackoffMs,
        this.pollIntervalMs * 2 ** Math.min(this.idleStreak, 4)
      );
      this.schedulePoll(this.active.size >= this.concurrency ? this.pollIntervalMs : nextDelay);
    }
  }

  private launchExecution(claimed: ClaimedTaskRecord): void {
    const taskId = claimed.task._id.toString();
    const abortController = new AbortController();
    const ownership: LeaseOwnership = {
      taskId,
      workerId: this.workerId,
      leaseToken: claimed.leaseToken,
      fencingGeneration: claimed.fencingGeneration,
    };

    const execution: ActiveExecution = {
      taskId,
      projectId: claimed.task.projectId,
      taskOid: claimed.task._id,
      ownership,
      executionId: claimed.executionId,
      attempt: claimed.task.attempts,
      startedAt: claimed.task.startedAt,
      abortController,
      leaseLost: false,
      heartbeatTimer: setInterval(() => {
        void this.renewExecutionLease(execution);
      }, this.heartbeatIntervalMs),
      promise: Promise.resolve(),
    };
    execution.heartbeatTimer.unref();

    this.active.set(taskId, execution);
    void this.emitWorkerHeartbeat();

    execution.promise = this.executeClaimedTask(claimed.task, execution).finally(() => {
      clearInterval(execution.heartbeatTimer);
      this.active.delete(taskId);
      void this.emitWorkerHeartbeat();
      if (!this.shuttingDown) {
        this.triggerWake();
      }
    });
  }

  private async renewExecutionLease(execution: ActiveExecution): Promise<void> {
    if (execution.leaseLost) {
      return;
    }
    try {
      const renewed = await renewTaskLease(execution.ownership, this.leaseDurationMs);
      if (!renewed) {
        execution.leaseLost = true;
        execution.abortController.abort(new Error('Lease renewal rejected; ownership lost'));
        logger.warn('worker_lease_lost', {
          workerId: this.workerId,
          taskId: execution.taskId,
          fencingGeneration: execution.ownership.fencingGeneration,
        });
      }
    } catch (err) {
      logger.warn('worker_lease_renewal_error', {
        workerId: this.workerId,
        taskId: execution.taskId,
        error: err,
      });
    }
  }

  private async executeClaimedTask(task: TaskDocument, execution: ActiveExecution): Promise<void> {
    const handlerType = task.handlerType;
    if (!handlerType) {
      await this.safeFail(execution, 'Task has no registered handlerType');
      return;
    }

    const handler = getRegisteredHandler(handlerType);
    if (!handler) {
      await this.safeFail(execution, `Handler "${handlerType}" is not registered`);
      return;
    }

    try {
      const validatedInput = validateHandlerInput(handlerType, task.inputPayload);
      const upstreamResults = await loadUpstreamResults(task);

      if (execution.leaseLost || execution.abortController.signal.aborted) {
        await this.handleAbortAfterShutdownOrLeaseLoss(execution);
        return;
      }

      const rawOutput = await handler.execute({
        taskId: execution.taskId,
        projectId: task.projectId.toString(),
        executionId: execution.executionId,
        workerId: this.workerId,
        attempt: execution.attempt,
        fencingGeneration: execution.ownership.fencingGeneration,
        input: validatedInput ?? {},
        upstreamResults,
        signal: execution.abortController.signal,
        reportProgress: async (progress, message) => {
          if (execution.leaseLost) {
            return;
          }
          const ok = await updateTaskProgress(execution.ownership, progress, message);
          if (!ok) {
            execution.leaseLost = true;
            execution.abortController.abort(new Error('Progress update rejected; lease lost'));
          }
        },
        log: async (level, message) => {
          if (execution.leaseLost) {
            return;
          }
          const ok = await appendFencedTaskLog(execution.ownership, level, message);
          if (!ok) {
            execution.leaseLost = true;
            execution.abortController.abort(new Error('Log update rejected; lease lost'));
          }
        },
      });

      if (execution.leaseLost || execution.abortController.signal.aborted) {
        await this.handleAbortAfterShutdownOrLeaseLoss(execution);
        return;
      }

      const validatedOutput = validateHandlerOutput(handlerType, rawOutput);
      await completeFencedTask({
        ownership: execution.ownership,
        outputResult: validatedOutput,
        message: `Handler "${handlerType}" completed (execution ${execution.executionId.slice(0, 8)})`,
      });
      this.completedCount += 1;
      logger.info('worker_task_completed', {
        workerId: this.workerId,
        taskId: execution.taskId,
        handlerType,
        attempt: execution.attempt,
        fencingGeneration: execution.ownership.fencingGeneration,
      });
    } catch (err) {
      if (execution.leaseLost) {
        // Ownership already lost; do not write a stale failure over a newer worker.
        logger.warn('worker_stale_result_dropped', {
          workerId: this.workerId,
          taskId: execution.taskId,
          fencingGeneration: execution.ownership.fencingGeneration,
        });
        return;
      }

      if (this.shuttingDown && execution.abortController.signal.aborted) {
        await this.handleAbortAfterShutdownOrLeaseLoss(execution);
        return;
      }

      const message = err instanceof Error ? err.message : 'Handler execution failed';
      await this.safeFail(execution, message);
    }
  }

  private async handleAbortAfterShutdownOrLeaseLoss(execution: ActiveExecution): Promise<void> {
    if (execution.leaseLost) {
      return;
    }
    if (this.shuttingDown) {
      await releaseTaskLeaseOnShutdown(
        execution.ownership,
        execution.executionId,
        execution.attempt,
        execution.startedAt,
        `Worker "${this.workerId}" shutting down cooperatively`
      ).catch((err: unknown) => {
        logger.warn('worker_release_on_shutdown_failed', {
          workerId: this.workerId,
          taskId: execution.taskId,
          error: err,
        });
      });
    }
  }

  private async safeFail(execution: ActiveExecution, message: string): Promise<void> {
    try {
      const result = await failFencedTask({
        ownership: execution.ownership,
        errorMessage: message,
      });
      this.failedCount += 1;
      logger.warn('worker_task_failed', {
        workerId: this.workerId,
        taskId: execution.taskId,
        requeued: result.requeued,
        blockedCount: result.blockedTasks.length,
        fencingGeneration: execution.ownership.fencingGeneration,
        error: message,
      });
    } catch (err) {
      logger.warn('worker_fail_write_rejected', {
        workerId: this.workerId,
        taskId: execution.taskId,
        error: err,
      });
    }
  }

  public async stop(): Promise<void> {
    if (this.shuttingDown) {
      return;
    }
    this.shuttingDown = true;
    this.running = false;
    logger.info('worker_shutdown_started', {
      workerId: this.workerId,
      activeCount: this.active.size,
    });

    if (this.pollTimer) {
      clearTimeout(this.pollTimer);
      this.pollTimer = null;
    }
    if (this.workerHeartbeatTimer) {
      clearInterval(this.workerHeartbeatTimer);
      this.workerHeartbeatTimer = null;
    }
    if (this.recoveryTimer) {
      clearInterval(this.recoveryTimer);
      this.recoveryTimer = null;
    }

    const stream = this.changeStream;
    this.changeStream = null;
    await stream?.close().catch(() => undefined);

    await this.emitWorkerHeartbeat();

    // Signal cooperative cancellation to all active executions.
    const pending = Array.from(this.active.values());
    for (const execution of pending) {
      execution.abortController.abort(new Error(`Worker "${this.workerId}" shutting down`));
    }

    if (pending.length > 0) {
      await Promise.race([
        Promise.allSettled(pending.map((p) => p.promise)),
        new Promise<void>((resolve) => {
          const t = setTimeout(resolve, this.shutdownGraceMs);
          t.unref();
        }),
      ]);
    }

    await markWorkerOffline(this.workerId, this.completedCount, this.failedCount).catch(
      (err: unknown) => {
        logger.warn('worker_offline_mark_failed', { workerId: this.workerId, error: err });
      }
    );

    logger.info('worker_shutdown_complete', {
      workerId: this.workerId,
      completedCount: this.completedCount,
      failedCount: this.failedCount,
      unfinishedCount: this.active.size,
    });
  }
}
