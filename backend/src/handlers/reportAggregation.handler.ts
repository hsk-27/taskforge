import { z } from 'zod';
import { metricsOutputSchema } from './metricsCalculation.handler.js';
import { projectSnapshotOutputSchema } from './projectSnapshot.handler.js';
import type { TaskHandlerDefinition } from './types.js';

export const aggregateReportInputSchema = z
  .object({
    title: z.string().trim().min(2).max(160).optional(),
    includeRecommendations: z.boolean().optional().default(true),
  })
  .strict();

export const aggregateReportOutputSchema = z.object({
  title: z.string(),
  summary: z.string(),
  generatedAt: z.string(),
  projectId: z.string(),
  projectName: z.string(),
  snapshot: z.object({
    capturedAt: z.string(),
    totalTasks: z.number().int().min(0),
    projectDescription: z.string(),
    note: z.string().nullable(),
  }),
  metrics: metricsOutputSchema,
  highlights: z.array(z.string()),
  recommendations: z.array(z.string()),
});

export type AggregateReportInput = z.infer<typeof aggregateReportInputSchema>;
export type AggregateReportOutput = z.infer<typeof aggregateReportOutputSchema>;

export const reportAggregationHandler: TaskHandlerDefinition<
  AggregateReportInput,
  AggregateReportOutput
> = {
  type: 'aggregate_report',
  label: 'Aggregate Report',
  description:
    'Combines validated upstream project_snapshot and calculate_metrics outputs into a structured report payload.',
  defaultInput: { includeRecommendations: true },
  inputSchema: aggregateReportInputSchema,
  outputSchema: aggregateReportOutputSchema,
  async execute(ctx) {
    const upstreamMetrics = ctx.upstreamResults.find((r) => r.handlerType === 'calculate_metrics');
    if (!upstreamMetrics) {
      throw new Error('aggregate_report requires an upstream calculate_metrics dependency');
    }
    const metrics = metricsOutputSchema.parse(upstreamMetrics.output);

    const upstreamSnapshot = ctx.upstreamResults.find((r) => r.handlerType === 'project_snapshot');
    const snapshot = upstreamSnapshot
      ? projectSnapshotOutputSchema.parse(upstreamSnapshot.output)
      : null;

    await ctx.reportProgress(40, 'Combining snapshot and metrics into report structure');

    const title = ctx.input.title ?? `${metrics.projectName} — Workflow Health Report`;
    const summary =
      `${metrics.completedTasks} of ${metrics.totalTasks} tasks completed (${metrics.completionPercent}%). ` +
      `${metrics.failedTasks} failed, ${metrics.blockedTasks} blocked, ${metrics.runningTasks} running, ` +
      `${metrics.readyTasks} ready, ${metrics.pendingTasks} pending across ${metrics.totalAttempts} total attempt(s).`;

    const highlights: string[] = [
      `Completion rate: ${metrics.completionPercent}% (${metrics.completedTasks}/${metrics.totalTasks})`,
      `Execution volume: ${metrics.totalAttempts} attempt(s) (avg ${metrics.averageAttempts} per task)`,
      `Priority mix: ${metrics.priorityDistribution.critical} critical, ${metrics.priorityDistribution.high} high, ${metrics.priorityDistribution.medium} medium, ${metrics.priorityDistribution.low} low`,
    ];

    if (snapshot?.note) {
      highlights.push(`Snapshot note: ${snapshot.note}`);
    }

    const recommendations: string[] = [];
    if (ctx.input.includeRecommendations) {
      if (metrics.failedTasks > 0) {
        recommendations.push(
          `Inspect and replay the ${metrics.failedTasks} failed task(s) to unblock dependent branches.`
        );
      }
      if (metrics.blockedTasks > 0) {
        recommendations.push(
          `${metrics.blockedTasks} downstream task(s) are blocked by upstream failures.`
        );
      }
      if (metrics.averageAttempts > 1.5) {
        recommendations.push(
          'Average retry count exceeds 1.5; review transient failure sources or timeout settings.'
        );
      }
      if (recommendations.length === 0) {
        recommendations.push('No immediate failure or retry anomalies detected in this snapshot.');
      }
    }

    await ctx.reportProgress(95, 'Report structure validated');
    return {
      title,
      summary,
      generatedAt: new Date().toISOString(),
      projectId: metrics.projectId,
      projectName: metrics.projectName,
      snapshot: {
        capturedAt: snapshot?.capturedAt ?? metrics.calculatedAt,
        totalTasks: snapshot?.totalTasks ?? metrics.totalTasks,
        projectDescription: snapshot?.projectDescription ?? '',
        note: snapshot?.note ?? null,
      },
      metrics,
      highlights,
      recommendations,
    };
  },
};
