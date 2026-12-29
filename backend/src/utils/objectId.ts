import { Types } from 'mongoose';
import { AppError } from './errors.js';

const HEX_OBJECT_ID_PATTERN = /^[a-fA-F0-9]{24}$/;

export function toObjectId(value: string, label = 'id'): Types.ObjectId {
  if (!HEX_OBJECT_ID_PATTERN.test(value)) {
    throw new AppError(400, 'INVALID_ID', `Invalid ${label}: "${value}"`);
  }
  return new Types.ObjectId(value);
}
