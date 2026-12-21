import { createHash, randomUUID } from 'node:crypto';
import jwt, { type SignOptions } from 'jsonwebtoken';
import { env } from '../config/env.js';
import type { Role } from '../models/user.model.js';
import { AppError } from './errors.js';

export interface TokenPayload {
  sub: string;
  email: string;
  role: Role;
  type: 'access' | 'refresh';
}

function parseTokenPayload(decoded: unknown, expectedType: 'access' | 'refresh'): TokenPayload {
  if (typeof decoded !== 'object' || decoded === null) {
    throw new AppError(401, 'INVALID_TOKEN', 'Invalid token payload');
  }
  const record = decoded as Record<string, unknown>;
  const { sub, email, role, type } = record;
  if (
    typeof sub !== 'string' ||
    typeof email !== 'string' ||
    (role !== 'ADMIN' && role !== 'MEMBER' && role !== 'WORKER') ||
    (type !== 'access' && type !== 'refresh') ||
    type !== expectedType
  ) {
    throw new AppError(401, 'INVALID_TOKEN', 'Invalid token claims');
  }
  return { sub, email, role, type };
}

export function signAccessToken(user: { id: string; email: string; role: Role }): string {
  const payload: TokenPayload = {
    sub: user.id,
    email: user.email,
    role: user.role,
    type: 'access',
  };
  return jwt.sign(payload, env.JWT_ACCESS_SECRET, {
    expiresIn: env.JWT_ACCESS_EXPIRES_IN as SignOptions['expiresIn'],
  });
}

export function signRefreshToken(user: { id: string; email: string; role: Role }): string {
  const payload: TokenPayload = {
    sub: user.id,
    email: user.email,
    role: user.role,
    type: 'refresh',
  };
  return jwt.sign(payload, env.JWT_REFRESH_SECRET, {
    expiresIn: env.JWT_REFRESH_EXPIRES_IN as SignOptions['expiresIn'],
    jwtid: randomUUID(),
  });
}

export function verifyAccessToken(token: string): TokenPayload {
  try {
    const decoded = jwt.verify(token, env.JWT_ACCESS_SECRET);
    return parseTokenPayload(decoded, 'access');
  } catch (err) {
    if (err instanceof AppError) {
      throw err;
    }
    if (err instanceof jwt.TokenExpiredError) {
      throw new AppError(401, 'TOKEN_EXPIRED', 'Access token has expired');
    }
    throw new AppError(401, 'INVALID_TOKEN', 'Invalid access token');
  }
}

export function verifyRefreshToken(token: string): TokenPayload {
  try {
    const decoded = jwt.verify(token, env.JWT_REFRESH_SECRET);
    return parseTokenPayload(decoded, 'refresh');
  } catch (err) {
    if (err instanceof AppError) {
      throw err;
    }
    if (err instanceof jwt.TokenExpiredError) {
      throw new AppError(401, 'REFRESH_TOKEN_EXPIRED', 'Refresh token has expired');
    }
    throw new AppError(401, 'INVALID_REFRESH_TOKEN', 'Invalid refresh token');
  }
}

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}
