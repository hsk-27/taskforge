import { Schema, model, type Document, type Types } from 'mongoose';

export const ROLES = ['ADMIN', 'MEMBER', 'WORKER'] as const;
export type Role = (typeof ROLES)[number];

export interface IUser {
  name: string;
  email: string;
  passwordHash: string;
  role: Role;
  refreshTokenHashes: string[];
  createdAt: Date;
  updatedAt: Date;
}

export interface UserDocument extends IUser, Document<Types.ObjectId> {}

const userSchema = new Schema<UserDocument>(
  {
    name: {
      type: String,
      required: true,
      trim: true,
      minlength: 2,
      maxlength: 80,
    },
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
    },
    passwordHash: {
      type: String,
      required: true,
      select: false,
    },
    role: {
      type: String,
      enum: ROLES,
      default: 'MEMBER',
      required: true,
    },
    // Store SHA-256 hashes of active refresh tokens (never raw tokens).
    refreshTokenHashes: {
      type: [String],
      default: [],
      select: false,
    },
  },
  {
    timestamps: true,
    versionKey: false,
  }
);

export const User = model<UserDocument>('User', userSchema);
