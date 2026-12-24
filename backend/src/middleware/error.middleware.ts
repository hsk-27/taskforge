import type { NextFunction, Request, Response } from 'express';
import mongoose from 'mongoose';
import { ZodError } from 'zod';
import { AppError } from '../utils/errors.js';
import { logger } from '../utils/logger.js';

interface ErrorBody {
  error: {
    code: string;
    message: string;
    details?: unknown;
  };
}

interface MongoDuplicateKeyError {
  code?: number;
  keyValue?: Record<string, unknown>;
}

export function notFoundHandler(req: Request, res: Response): void {
  const body: ErrorBody = {
    error: {
      code: 'NOT_FOUND',
      message: `Route ${req.method} ${req.originalUrl} not found`,
    },
  };
  res.status(404).json(body);
}

export function errorHandler(
  err: unknown,
  req: Request,
  res: Response,
  _next: NextFunction
): void {
  if (err instanceof AppError) {
    const body: ErrorBody = {
      error: {
        code: err.code,
        message: err.message,
        ...(err.details !== undefined ? { details: err.details } : {}),
      },
    };
    res.status(err.statusCode).json(body);
    return;
  }

  if (err instanceof ZodError) {
    const details = err.issues.map((issue) => ({
      path: issue.path.join('.'),
      message: issue.message,
    }));
    res.status(400).json({
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Request validation failed',
        details,
      },
    } satisfies ErrorBody);
    return;
  }

  if (err instanceof mongoose.Error.CastError) {
    res.status(400).json({
      error: {
        code: 'INVALID_ID',
        message: `Invalid value for field "${err.path}"`,
      },
    } satisfies ErrorBody);
    return;
  }

  if (err instanceof mongoose.Error.ValidationError) {
    const details = Object.values(err.errors).map((e) => ({
      path: e.path,
      message: e.message,
    }));
    res.status(400).json({
      error: {
        code: 'MONGOOSE_VALIDATION_ERROR',
        message: 'Database validation failed',
        details,
      },
    } satisfies ErrorBody);
    return;
  }

  if (typeof err === 'object' && err !== null) {
    const mongoErr = err as MongoDuplicateKeyError;
    if (mongoErr.code === 11000) {
      res.status(409).json({
        error: {
          code: 'DUPLICATE_KEY',
          message: 'A resource with the same unique value already exists',
          details: mongoErr.keyValue,
        },
      } satisfies ErrorBody);
      return;
    }
  }

  // Malformed JSON body raised by express.json()
  if (err instanceof SyntaxError && 'status' in err && (err as { status?: number }).status === 400) {
    res.status(400).json({
      error: {
        code: 'INVALID_JSON',
        message: 'Malformed JSON request body',
      },
    } satisfies ErrorBody);
    return;
  }

  logger.error('unhandled_error', {
    requestId: req.requestId,
    method: req.method,
    path: req.path,
    error: err,
  });
  res.status(500).json({
    error: {
      code: 'INTERNAL_SERVER_ERROR',
      message: 'An unexpected error occurred',
    },
  } satisfies ErrorBody);
}
