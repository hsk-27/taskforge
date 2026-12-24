import { Schema, model, type Document, type Types } from 'mongoose';

export const TASK_STATUSES = [
  'PENDING',
  'READY',
  'RUNNING',
  'COMPLETED',
  'FAILED',
] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

export const LOG_LEVELS = ['INFO', 'WARN', 'ERROR'] as const;
export type LogLevel = (typeof LOG_LEVELS)[number];

export interface IExecutionLog {
  timestamp: Date;
  level: LogLevel;
  message: string;
}

export interface ITask {
  projectId: Types.ObjectId;
  title: string;
  description: string;
  status: TaskStatus;
  priority: number;
  dependsOn: Types.ObjectId[];
  claimedBy: Types.ObjectId | null;
  workerId: string | null;
  leaseExpiresAt: Date | null;
  attempts: number;
  maxAttempts: number;
  needsUnlock: boolean;
  executionLogs: IExecutionLog[];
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
    claimedBy: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    workerId: {
      type: String,
      default: null,
      trim: true,
      maxlength: 80,
    },
    leaseExpiresAt: {
      type: Date,
      default: null,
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
    executionLogs: {
      type: [executionLogSchema],
      default: [],
    },
  },
  {
    timestamps: true,
    versionKey: false,
  }
);

// Primary queue-claim index: match project + READY, sort by priority desc, FIFO createdAt asc.
taskSchema.index({ projectId: 1, status: 1, priority: -1, createdAt: 1 });
// Global stale-lease recovery scan index.
taskSchema.index({ status: 1, leaseExpiresAt: 1 });
// Project-scoped stale-lease recovery index used inside atomic claim queries.
taskSchema.index({ projectId: 1, status: 1, leaseExpiresAt: 1 });
// Reverse dependency lookup index: find downstream tasks waiting on a completed task.
taskSchema.index({ projectId: 1, dependsOn: 1 });
// Fast lookup for completed tasks whose downstream unlock reconciliation is pending.
taskSchema.index({ projectId: 1, status: 1, needsUnlock: 1 });

export const Task = model<TaskDocument>('Task', taskSchema);
