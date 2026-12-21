import { Types } from 'mongoose';
import { AppError } from './errors.js';

export function toObjectId(value: string, label = 'id'): Types.ObjectId {
  if (!Types.ObjectId.isValid(value)) {
    throw new AppError(400, 'INVALID_ID', `Invalid ${label}: "${value}"`);
  }
  return new Types.ObjectId(value);
}
