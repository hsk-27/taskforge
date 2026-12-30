import { z } from 'zod';
import { Project } from '../models/project.model.js';
import { Task } from '../models/task.model.js';
import { toObjectId } from '../utils/objectId.js';
import type { TaskHandlerDefinition } from './types.js';

export const projectSnapshotInputSchema = z
  .object({
    includeCompletedOnly: z.boolean().optional().default(false),
    note: z.string().trim().max(300).optional(),
  })
  .strict();

export const projectSnapshotTaskSchema = z.object({
  id: z.string(),
  title: z.string(),
  status: z.enum(['PENDING', 'READY', 'RUNNING', 'COMPLETED', 'FAILED', 'BLOCKED']),
  priority: z.number().int().min(1).max(10),
  attempts: z.number().int().min(0),
  maxAttempts: z.number().int().min(1).max(10),
  handlerType: z.string().nullable(),
});

export const projectSnapshotOutputSchema = z.object({
  projectId: z.string(),
  projectName: z.string(),
  projectDescription: z.string(),
  capturedAt: z.string(),
  note: z.string().nullable(),
  totalTasks: z.number().int().min(0),
  tasks: z.array(projectSnapshotTaskSchema),
});

export type ProjectSnapshotInput = z.infer<typeof projectSnapshotInputSchema>;
export type ProjectSnapshotOutput = z.infer<typeof projectSnapshotOutputSchema>;

export const projectSnapshotHandler: TaskHandlerDefinition<
  ProjectSnapshotInput,
  ProjectSnapshotOutput
> = {
  type: 'project_snapshot',
  label: 'Project Snapshot',
  description: 'Captures project metadata and task states from MongoDB into a validated snapshot.',
  defaultInput: { includeCompletedOnly: false },
  inputSchema: projectSnapshotInputSchema,
  outputSchema: projectSnapshotOutputSchema,
  async execute(ctx) {
    const projectOid = toObjectId(ctx.projectId, 'projectId');
    await ctx.reportProgress(20, 'Reading project metadata from MongoDB');

    const project = await Project.findById(projectOid, { name: 1, description: 1 }).lean();
    if (!project) {
      throw new Error(`Project "${ctx.projectId}" not found while taking snapshot`);
    }

    if (ctx.signal.aborted) {
      throw new Error('Execution aborted before loading tasks');
    }

    await ctx.reportProgress(60, 'Capturing task snapshot records');
    const query: Record<string, unknown> = { projectId: projectOid };
    if (ctx.input.includeCompletedOnly) {
      query.status = 'COMPLETED';
    }
    const tasks = await Task.find(query, {
      title: 1,
      status: 1,
      priority: 1,
      attempts: 1,
      maxAttempts: 1,
      handlerType: 1,
    })
      .sort({ priority: -1, createdAt: 1 })
      .limit(500)
      .lean();

    await ctx.reportProgress(95, `Captured ${tasks.length} task(s)`);
    return {
      projectId: ctx.projectId,
      projectName: project.name,
      projectDescription: project.description,
      capturedAt: new Date().toISOString(),
      note: ctx.input.note ?? null,
      totalTasks: tasks.length,
      tasks: tasks.map((task) => ({
        id: task._id.toString(),
        title: task.title,
        status: task.status,
        priority: task.priority,
        attempts: task.attempts,
        maxAttempts: task.maxAttempts,
        handlerType: task.handlerType ?? null,
      })),
    };
  },
};
