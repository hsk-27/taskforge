import { Schema, model, type Document, type Types } from 'mongoose';
import { ROLES, type Role } from './user.model.js';

export interface IProjectMember {
  userId: Types.ObjectId;
  role: Role;
}

export interface IGraphLock {
  token: string;
  expiresAt: Date;
}

export interface IProject {
  name: string;
  description: string;
  ownerId: Types.ObjectId;
  members: IProjectMember[];
  graphVersion: number;
  graphLock: IGraphLock | null;
  deleting: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface ProjectDocument extends IProject, Document<Types.ObjectId> {}

const projectMemberSchema = new Schema<IProjectMember>(
  {
    userId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    role: {
      type: String,
      enum: ROLES,
      required: true,
    },
  },
  { _id: false }
);

const graphLockSchema = new Schema<IGraphLock>(
  {
    token: {
      type: String,
      required: true,
    },
    expiresAt: {
      type: Date,
      required: true,
    },
  },
  { _id: false }
);

const projectSchema = new Schema<ProjectDocument>(
  {
    name: {
      type: String,
      required: true,
      trim: true,
      minlength: 2,
      maxlength: 120,
    },
    description: {
      type: String,
      default: '',
      trim: true,
      maxlength: 500,
    },
    ownerId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    members: {
      type: [projectMemberSchema],
      default: [],
    },
    // Monotonic revision bumped on serialized graph mutations for multi-instance safety.
    graphVersion: {
      type: Number,
      default: 0,
      min: 0,
      required: true,
    },
    // Short-lived database lease serializing DAG mutations, unlocks, and deletion per project.
    graphLock: {
      type: graphLockSchema,
      default: null,
      select: false,
    },
    // Recoverable deletion state prevents concurrent writes while tasks are being removed.
    deleting: {
      type: Boolean,
      default: false,
      required: true,
    },
  },
  {
    timestamps: true,
    versionKey: false,
  }
);

projectSchema.index({ ownerId: 1 });
projectSchema.index({ 'members.userId': 1 });

export const Project = model<ProjectDocument>('Project', projectSchema);
