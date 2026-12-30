import { Schema, model, type Document, type Types } from 'mongoose';

export const WORKER_STATUSES = ['ONLINE', 'SHUTTING_DOWN', 'OFFLINE'] as const;
export type WorkerStatus = (typeof WORKER_STATUSES)[number];

export interface IWorkerRegistration {
  workerId: string;
  status: WorkerStatus;
  hostname: string;
  pid: number;
  concurrency: number;
  activeCount: number;
  activeTaskIds: Types.ObjectId[];
  activeProjectIds: Types.ObjectId[];
  completedCount: number;
  failedCount: number;
  startedAt: Date;
  lastHeartbeatAt: Date;
  stoppedAt: Date | null;
  expiresAt: Date;
}

export interface WorkerRegistrationDocument extends IWorkerRegistration, Document<Types.ObjectId> {}

const workerRegistrationSchema = new Schema<WorkerRegistrationDocument>(
  {
    workerId: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      maxlength: 120,
    },
    status: {
      type: String,
      enum: WORKER_STATUSES,
      default: 'ONLINE',
      required: true,
    },
    hostname: {
      type: String,
      required: true,
      trim: true,
      maxlength: 120,
    },
    pid: {
      type: Number,
      required: true,
      min: 0,
    },
    concurrency: {
      type: Number,
      required: true,
      min: 1,
      max: 64,
    },
    activeCount: {
      type: Number,
      default: 0,
      min: 0,
      required: true,
    },
    activeTaskIds: {
      type: [Schema.Types.ObjectId],
      ref: 'Task',
      default: [],
    },
    activeProjectIds: {
      type: [Schema.Types.ObjectId],
      ref: 'Project',
      default: [],
    },
    completedCount: {
      type: Number,
      default: 0,
      min: 0,
      required: true,
    },
    failedCount: {
      type: Number,
      default: 0,
      min: 0,
      required: true,
    },
    startedAt: {
      type: Date,
      required: true,
    },
    lastHeartbeatAt: {
      type: Date,
      required: true,
    },
    stoppedAt: {
      type: Date,
      default: null,
    },
    // Eventual cleanup for stale stopped worker records (never treated as exact online timer).
    expiresAt: {
      type: Date,
      required: true,
    },
  },
  {
    timestamps: true,
    versionKey: false,
  }
);

workerRegistrationSchema.index({ status: 1, lastHeartbeatAt: 1 });
workerRegistrationSchema.index({ activeProjectIds: 1, status: 1 });
workerRegistrationSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const WorkerRegistration = model<WorkerRegistrationDocument>(
  'WorkerRegistration',
  workerRegistrationSchema
);
