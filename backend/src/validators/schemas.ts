import { z } from 'zod';
import { HANDLER_TYPES } from '../handlers/types.js';
import { ROLES } from '../models/user.model.js';
import { TASK_STATUSES } from '../models/task.model.js';

export const objectIdSchema = z
  .string()
  .regex(/^[a-fA-F0-9]{24}$/, 'Must be a valid 24-character MongoDB ObjectId');

// Auth schemas
export const registerSchema = z.object({
  name: z.string().trim().min(2).max(80),
  email: z.string().trim().toLowerCase().email().max(160),
  password: z.string().min(8, 'Password must be at least 8 characters').max(128),
  // Self-registration is scoped to MEMBER or WORKER; project creators gain ADMIN within their project.
  role: z.enum(['MEMBER', 'WORKER']).optional().default('MEMBER'),
});

export const loginSchema = z.object({
  email: z.string().trim().toLowerCase().email(),
  password: z.string().min(1, 'Password is required').max(128),
});

// Project schemas
export const projectIdParamSchema = z.object({
  projectId: objectIdSchema,
});

export const projectMemberParamSchema = z.object({
  projectId: objectIdSchema,
  userId: objectIdSchema,
});

export const createProjectSchema = z.object({
  name: z.string().trim().min(2).max(120),
  description: z.string().trim().max(500).optional().default(''),
});

export const updateProjectSchema = z
  .object({
    name: z.string().trim().min(2).max(120).optional(),
    description: z.string().trim().max(500).optional(),
  })
  .refine((data) => data.name !== undefined || data.description !== undefined, {
    message: 'At least one field (name or description) must be provided',
  });

export const addMemberSchema = z.object({
  email: z.string().trim().toLowerCase().email(),
  role: z.enum(ROLES),
});

// Task schemas
export const taskIdParamSchema = z.object({
  taskId: objectIdSchema,
});

export const listTasksQuerySchema = z.object({
  status: z.enum(TASK_STATUSES).optional(),
  sort: z.enum(['priority', 'createdAt']).optional().default('priority'),
});

const inputPayloadSchema = z.record(z.unknown()).nullable().optional();

export const createTaskSchema = z.object({
  title: z.string().trim().min(1).max(160),
  description: z.string().trim().max(1000).optional().default(''),
  priority: z.number().int().min(1).max(10).optional().default(5),
  maxAttempts: z.number().int().min(1).max(10).optional().default(3),
  dependsOn: z.array(objectIdSchema).max(50, 'Maximum 50 dependencies per task').optional().default([]),
  handlerType: z.enum(HANDLER_TYPES).nullable().optional().default(null),
  inputPayload: inputPayloadSchema,
});

export const updateTaskSchema = z
  .object({
    title: z.string().trim().min(1).max(160).optional(),
    description: z.string().trim().max(1000).optional(),
    priority: z.number().int().min(1).max(10).optional(),
    maxAttempts: z.number().int().min(1).max(10).optional(),
    dependsOn: z.array(objectIdSchema).max(50, 'Maximum 50 dependencies per task').optional(),
    handlerType: z.enum(HANDLER_TYPES).nullable().optional(),
    inputPayload: inputPayloadSchema,
  })
  .refine(
    (data) =>
      data.title !== undefined ||
      data.description !== undefined ||
      data.priority !== undefined ||
      data.maxAttempts !== undefined ||
      data.dependsOn !== undefined ||
      data.handlerType !== undefined ||
      data.inputPayload !== undefined,
    { message: 'At least one field must be provided for update' }
  );

// Job claiming & lease schemas
export const claimJobSchema = z
  .object({
    leaseDurationMs: z.number().int().min(1000).max(3_600_000).optional(),
    workerId: z.string().trim().min(1).max(80).optional(),
  })
  .optional()
  .default({});

export const completeTaskSchema = z
  .object({
    message: z.string().trim().min(1).max(500).optional(),
    workerId: z.string().trim().min(1).max(80).optional(),
  })
  .optional()
  .default({});

export const failTaskSchema = z
  .object({
    message: z.string().trim().min(1).max(500).optional(),
    workerId: z.string().trim().min(1).max(80).optional(),
  })
  .optional()
  .default({});
