import { z } from 'zod';
import { projectSnapshotOutputSchema } from './projectSnapshot.handler.js';
import type { TaskHandlerDefinition } from './types.js';

export const metricsInputSchema = z
  .object({
    includePriorityBreakdown: z.boolean().optional().default(true),
  })
  .strict();

export const metricsOutputSchema = z.object({
  projectId: z.string(),
  projectName: z.string(),
  calculatedAt: z.string(),
  sourceSnapshotTaskId: z.string(),
  totalTasks: z.number().int().min(0),
  completedTasks: z.number().int().min(0),
  failedTasks: z.number().int().min(0),
  blockedTasks: z.number().int().min(0),
  runningTasks: z.number().int().min(0),
  readyTasks: z.number().int().min(0),
  pendingTasks: z.number().int().min(0),
  completionPercent: z.number().min(0).max(100),
  totalAttempts: z.number().int().min(0),
  averageAttempts: z.number().min(0),
  priorityDistribution: z.object({
    low: z.number().int().min(0),
    medium: z.number().int().min(0),
    high: z.number().int().min(0),
    critical: z.number().int().min(0),
  }),
});

export type MetricsInput = z.infer<typeof metricsInputSchema>;
export type MetricsOutput = z.infer<typeof metricsOutputSchema>;

export const metricsCalculationHandler: TaskHandlerDefinition<MetricsInput, MetricsOutput> = {
  type: 'calculate_metrics',
  label: 'Calculate Metrics',
  description:
    'Consumes an upstream project_snapshot output and computes completion, status, attempt, and priority metrics.',
  defaultInput: { includePriorityBreakdown: true },
  inputSchema: metricsInputSchema,
  outputSchema: metricsOutputSchema,
  async execute(ctx) {
    const upstreamSnapshot = ctx.upstreamResults.find((r) => r.handlerType === 'project_snapshot');
    if (!upstreamSnapshot) {
      throw new Error('calculate_metrics requires an upstream project_snapshot dependency');
    }

    const snapshot = projectSnapshotOutputSchema.parse(upstreamSnapshot.output);
    await ctx.reportProgress(35, `Analyzing ${snapshot.tasks.length} task(s) from snapshot`);

    let completedTasks = 0;
    let failedTasks = 0;
    let blockedTasks = 0;
    let runningTasks = 0;
    let readyTasks = 0;
    let pendingTasks = 0;
    let totalAttempts = 0;

    const priorityDistribution = { low: 0, medium: 0, high: 0, critical: 0 };

    for (const task of snapshot.tasks) {
      totalAttempts += task.attempts;
      switch (task.status) {
        case 'COMPLETED':
          completedTasks += 1;
          break;
        case 'FAILED':
          failedTasks += 1;
          break;
        case 'BLOCKED':
          blockedTasks += 1;
          break;
        case 'RUNNING':
          runningTasks += 1;
          break;
        case 'READY':
          readyTasks += 1;
          break;
        case 'PENDING':
          pendingTasks += 1;
          break;
      }

      if (ctx.input.includePriorityBreakdown) {
        if (task.priority <= 3) priorityDistribution.low += 1;
        else if (task.priority <= 6) priorityDistribution.medium += 1;
        else if (task.priority <= 8) priorityDistribution.high += 1;
        else priorityDistribution.critical += 1;
      }
    }

    const totalTasks = snapshot.tasks.length;
    const completionPercent =
      totalTasks > 0 ? Math.round((completedTasks / totalTasks) * 1000) / 10 : 0;
    const averageAttempts =
      totalTasks > 0 ? Math.round((totalAttempts / totalTasks) * 100) / 100 : 0;

    await ctx.reportProgress(95, `Computed metrics (${completionPercent}% complete)`);
    return {
      projectId: snapshot.projectId,
      projectName: snapshot.projectName,
      calculatedAt: new Date().toISOString(),
      sourceSnapshotTaskId: upstreamSnapshot.taskId,
      totalTasks,
      completedTasks,
      failedTasks,
      blockedTasks,
      runningTasks,
      readyTasks,
      pendingTasks,
      completionPercent,
      totalAttempts,
      averageAttempts,
      priorityDistribution,
    };
  },
};
