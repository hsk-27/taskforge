import { Schema, model, type Document, type Types } from 'mongoose';

export interface IReport {
  projectId: Types.ObjectId;
  taskId: Types.ObjectId;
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

export interface ReportDocument extends IReport, Document<Types.ObjectId> {}

const reportSchema = new Schema<ReportDocument>(
  {
    projectId: {
      type: Schema.Types.ObjectId,
      ref: 'Project',
      required: true,
    },
    taskId: {
      type: Schema.Types.ObjectId,
      ref: 'Task',
      required: true,
    },
    executionId: {
      type: String,
      required: true,
      trim: true,
      maxlength: 120,
    },
    title: {
      type: String,
      required: true,
      trim: true,
      maxlength: 200,
    },
    summary: {
      type: String,
      required: true,
      maxlength: 2000,
    },
    snapshot: {
      type: Schema.Types.Mixed,
      required: true,
    },
    metrics: {
      type: Schema.Types.Mixed,
      required: true,
    },
    highlights: {
      type: [String],
      default: [],
    },
    recommendations: {
      type: [String],
      default: [],
    },
    generatedByWorkerId: {
      type: String,
      required: true,
      trim: true,
      maxlength: 120,
    },
  },
  {
    timestamps: true,
    versionKey: false,
  }
);

reportSchema.index({ projectId: 1, createdAt: -1 });
// Idempotency key prevents duplicate report documents on retried attempts of the same execution.
reportSchema.index({ taskId: 1, executionId: 1 }, { unique: true });

export const Report = model<ReportDocument>('Report', reportSchema);
