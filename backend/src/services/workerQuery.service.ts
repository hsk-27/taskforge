import { env } from '../config/env.js';
import { Report, type ReportDocument } from '../models/report.model.js';
import { Task } from '../models/task.model.js';
import { WorkerRegistration, type WorkerStatus } from '../models/worker.model.js';
import { toObjectId } from '../utils/objectId.js';
import { assertProjectAccess } from './project.service.js';

export type DerivedWorkerStatus = WorkerStatus | 'STALE';

export interface WorkerView {
  workerId: string;
  status: DerivedWorkerStatus;
  hostname: string;
  pid: number;
  concurrency: number;
  activeCount: number;
  activeTaskIds: string[];
  activeProjectIds: string[];
  completedCount: number;
  failedCount: number;
  startedAt: Date;
  lastHeartbeatAt: Date;
  stoppedAt: Date | null;
}

export interface QueueHealthView {
  pending: number;
  readyExecutable: number;
  readyPlanningOnly: number;
  retryWaiting: number;
  running: number;
  expiredLeases: number;
  completed: number;
  failed: number;
  blocked: number;
}

export interface ReportView {
  id: string;
  projectId: string;
  taskId: string;
  executionId: string;
  title: string;
  summary: string;
  snapshot: Record<string, unknown>;
  metrics: Record<string, unknown>;
  highlights: string[];
  recommendations: string[];
  generatedByWorkerId: string;
  createdAt: Date;
  updatedAt: Date;
}

function toReportView(doc: ReportDocument): ReportView {
  return {
    id: doc._id.toString(),
    projectId: doc.projectId.toString(),
    taskId: doc.taskId.toString(),
    executionId: doc.executionId,
    title: doc.title,
    summary: doc.summary,
    snapshot: doc.snapshot,
    metrics: doc.metrics,
    highlights: doc.highlights,
    recommendations: doc.recommendations,
    generatedByWorkerId: doc.generatedByWorkerId,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

export async function getProjectWorkersAndHealth(
  projectId: string,
  userId: string
): Promise<{ workers: WorkerView[]; queueHealth: QueueHealthView; workerStaleMs: number }> {
  await assertProjectAccess(projectId, userId);
  const projectOid = toObjectId(projectId, 'projectId');
  const now = new Date();
  const staleCutoffMs = env.WORKER_STALE_MS;

  const [workerDocs, tasks] = await Promise.all([
    WorkerRegistration.find({}).sort({ lastHeartbeatAt: -1 }).limit(50).lean(),
    Task.find(
      { projectId: projectOid },
      { status: 1, handlerType: 1, nextRunAt: 1, leaseExpiresAt: 1 }
    ).lean(),
  ]);

  const workers: WorkerView[] = workerDocs.map((doc) => {
    const ageMs = now.getTime() - doc.lastHeartbeatAt.getTime();
    const status: DerivedWorkerStatus =
      doc.status === 'ONLINE' && ageMs > staleCutoffMs ? 'STALE' : doc.status;
    return {
      workerId: doc.workerId,
      status,
      hostname: doc.hostname,
      pid: doc.pid,
      concurrency: doc.concurrency,
      activeCount: doc.activeCount,
      activeTaskIds: doc.activeTaskIds.map((id) => id.toString()),
      activeProjectIds: doc.activeProjectIds.map((id) => id.toString()),
      completedCount: doc.completedCount,
      failedCount: doc.failedCount,
      startedAt: doc.startedAt,
      lastHeartbeatAt: doc.lastHeartbeatAt,
      stoppedAt: doc.stoppedAt,
    };
  });

  const queueHealth: QueueHealthView = {
    pending: 0,
    readyExecutable: 0,
    readyPlanningOnly: 0,
    retryWaiting: 0,
    running: 0,
    expiredLeases: 0,
    completed: 0,
    failed: 0,
    blocked: 0,
  };

  for (const task of tasks) {
    switch (task.status) {
      case 'PENDING':
        queueHealth.pending += 1;
        break;
      case 'READY':
        if (task.nextRunAt && task.nextRunAt > now) {
          queueHealth.retryWaiting += 1;
        } else if (task.handlerType) {
          queueHealth.readyExecutable += 1;
        } else {
          queueHealth.readyPlanningOnly += 1;
        }
        break;
      case 'RUNNING':
        queueHealth.running += 1;
        if (task.leaseExpiresAt && task.leaseExpiresAt < now) {
          queueHealth.expiredLeases += 1;
        }
        break;
      case 'COMPLETED':
        queueHealth.completed += 1;
        break;
      case 'FAILED':
        queueHealth.failed += 1;
        break;
      case 'BLOCKED':
        queueHealth.blocked += 1;
        break;
    }
  }

  return { workers, queueHealth, workerStaleMs: staleCutoffMs };
}

export async function listProjectReports(
  projectId: string,
  userId: string
): Promise<ReportView[]> {
  await assertProjectAccess(projectId, userId);
  const projectOid = toObjectId(projectId, 'projectId');
  const docs = await Report.find({ projectId: projectOid }).sort({ createdAt: -1 }).limit(50);
  return docs.map(toReportView);
}
