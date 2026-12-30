import { Schema, model, type Document, type Types } from 'mongoose';

export const TASK_STATUSES = [
  'PENDING',
  'READY',
  'RUNNING',
  'COMPLETED',
  'FAILED',
  'BLOCKED',
] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

export const LOG_LEVELS = ['INFO', 'WARN', 'ERROR'] as const;
export type LogLevel = (typeof LOG_LEVELS)[number];

export const EXECUTION_OUTCOMES = [
  'COMPLETED',
  'FAILED',
  'LEASE_EXPIRED',
  'REPLAYED',
  'CANCELLED',
] as const;
export type ExecutionOutcome = (typeof EXECUTION_OUTCOMES)[number];

export const MAX_EXECUTION_HISTORY = 20;

export interface IExecutionLog {
  timestamp: Date;
  level: LogLevel;
  message: string;
}

export interface IExecutionHistoryEntry {
  executionId: string;
  attempt: number;
  fencingGeneration: number;
  workerId: string | null;
  status: ExecutionOutcome;
  startedAt: Date | null;
  finishedAt: Date;
  durationMs: number | null;
  errorMessage?: string;
}

export interface ITask {
  projectId: Types.ObjectId;
  title: string;
  description: string;
  status: TaskStatus;
  priority: number;
  dependsOn: Types.ObjectId[];
  handlerType: string | null;
  inputPayload: Record<string, unknown> | null;
  outputResult: unknown | null;
  executionId: string | null;
  claimedBy: Types.ObjectId | null;
  workerId: string | null;
  leaseToken: string | null;
  fencingGeneration: number;
  leaseExpiresAt: Date | null;
  startedAt: Date | null;
  completedAt: Date | null;
  failedAt: Date | null;
  lastHeartbeatAt: Date | null;
  nextRunAt: Date | null;
  failureReason: string | null;
  blockedByTaskId: Types.ObjectId | null;
  blockedReason: string | null;
  progress: number;
  progressMessage: string | null;
  attempts: number;
  maxAttempts: number;
  needsUnlock: boolean;
  needsPropagation: boolean;
  executionLogs: IExecutionLog[];
  executionHistory: IExecutionHistoryEntry[];
  createdAt: Date;
  updatedAt: Date;
}

export interface TaskDocument extends ITask, Document<Types.ObjectId> {}

const executionLogSchema = new Schema<IExecutionLog>(
  {
    timestamp: {
      type: Date,
      required: true,
      default: Date.now,
    },
    level: {
      type: String,
      enum: LOG_LEVELS,
      required: true,
    },
    message: {
      type: String,
      required: true,
      maxlength: 1000,
    },
  },
  { _id: false }
);

const executionHistorySchema = new Schema<IExecutionHistoryEntry>(
  {
    executionId: {
      type: String,
      required: true,
      maxlength: 120,
    },
    attempt: {
      type: Number,
      required: true,
      min: 0,
    },
    fencingGeneration: {
      type: Number,
      required: true,
      min: 0,
    },
    workerId: {
      type: String,
      default: null,
      maxlength: 120,
    },
    status: {
      type: String,
      enum: EXECUTION_OUTCOMES,
      required: true,
    },
    startedAt: {
      type: Date,
      default: null,
    },
    finishedAt: {
      type: Date,
      required: true,
    },
    durationMs: {
      type: Number,
      default: null,
      min: 0,
    },
    errorMessage: {
      type: String,
      maxlength: 500,
    },
  },
  { _id: false }
);

const taskSchema = new Schema<TaskDocument>(
  {
    projectId: {
      type: Schema.Types.ObjectId,
      ref: 'Project',
      required: true,
    },
    title: {
      type: String,
      required: true,
      trim: true,
      minlength: 1,
      maxlength: 160,
    },
    description: {
      type: String,
      default: '',
      trim: true,
      maxlength: 1000,
    },
    status: {
      type: String,
      enum: TASK_STATUSES,
      default: 'PENDING',
      required: true,
    },
    priority: {
      type: Number,
      default: 5,
      min: 1,
      max: 10,
      required: true,
    },
    dependsOn: {
      type: [Schema.Types.ObjectId],
      ref: 'Task',
      default: [],
    },
    // Null marks planning/legacy tasks that background workers must never claim.
    handlerType: {
      type: String,
      default: null,
      trim: true,
      maxlength: 80,
    },
    inputPayload: {
      type: Schema.Types.Mixed,
      default: null,
    },
    outputResult: {
      type: Schema.Types.Mixed,
      default: null,
    },
    executionId: {
      type: String,
      default: null,
      maxlength: 120,
    },
    claimedBy: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    workerId: {
      type: String,
      default: null,
      trim: true,
      maxlength: 120,
    },
    // Secret per-claim token verified on every fenced worker mutation; never exposed via public API views.
    leaseToken: {
      type: String,
      default: null,
      select: false,
    },
    // Monotonic ownership counter incremented on every claim to reject stale attempts permanently.
    fencingGeneration: {
      type: Number,
      default: 0,
      min: 0,
      required: true,
    },
    leaseExpiresAt: {
      type: Date,
      default: null,
    },
    startedAt: {
      type: Date,
      default: null,
    },
    completedAt: {
      type: Date,
      default: null,
    },
    failedAt: {
      type: Date,
      default: null,
    },
    lastHeartbeatAt: {
      type: Date,
      default: null,
    },
    nextRunAt: {
      type: Date,
      default: null,
    },
    failureReason: {
      type: String,
      default: null,
      maxlength: 1000,
    },
    blockedByTaskId: {
      type: Schema.Types.ObjectId,
      ref: 'Task',
      default: null,
    },
    blockedReason: {
      type: String,
      default: null,
      maxlength: 500,
    },
    progress: {
      type: Number,
      default: 0,
      min: 0,
      max: 100,
      required: true,
    },
    progressMessage: {
      type: String,
      default: null,
      maxlength: 300,
    },
    attempts: {
      type: Number,
      default: 0,
      min: 0,
      required: true,
    },
    maxAttempts: {
      type: Number,
      default: 3,
      min: 1,
      max: 10,
      required: true,
    },
    // Durable marker set atomically when a task completes so crashes before unlocking are recoverable.
    needsUnlock: {
      type: Boolean,
      default: false,
      required: true,
    },
    // Durable marker set atomically on terminal FAILED so crashes before blocking descendants are recoverable.
    needsPropagation: {
      type: Boolean,
      default: false,
      required: true,
    },
    executionLogs: {
      type: [executionLogSchema],
      default: [],
    },
    executionHistory: {
      type: [executionHistorySchema],
      default: [],
    },
  },
  {
    timestamps: true,
    versionKey: false,
  }
);

// Primary project-scoped queue-claim index: match project + READY, sort by priority desc, FIFO createdAt asc.
taskSchema.index({ projectId: 1, status: 1, priority: -1, createdAt: 1 });
// Global worker claim index for executable READY tasks respecting retry schedule.
taskSchema.index({ status: 1, handlerType: 1, nextRunAt: 1, priority: -1, createdAt: 1 });
// Global stale-lease recovery scan index.
taskSchema.index({ status: 1, leaseExpiresAt: 1 });
// Project-scoped stale-lease recovery index used inside atomic claim queries.
taskSchema.index({ projectId: 1, status: 1, leaseExpiresAt: 1 });
// Reverse dependency lookup index: find downstream tasks waiting on a completed or failed task.
taskSchema.index({ projectId: 1, dependsOn: 1 });
// Fast lookup for completed tasks whose downstream unlock reconciliation is pending.
taskSchema.index({ projectId: 1, status: 1, needsUnlock: 1 });
// Fast lookup for terminally failed tasks whose downstream BLOCKED propagation is pending.
taskSchema.index({ status: 1, needsPropagation: 1 });

export const Task = model<TaskDocument>('Task', taskSchema);
