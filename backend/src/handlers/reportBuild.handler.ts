import { z } from 'zod';
import { Report } from '../models/report.model.js';
import { toObjectId } from '../utils/objectId.js';
import { aggregateReportOutputSchema } from './reportAggregation.handler.js';
import type { TaskHandlerDefinition } from './types.js';

export const buildReportInputSchema = z
  .object({
    reportTitle: z.string().trim().min(2).max(200).optional(),
  })
  .strict();

export const buildReportOutputSchema = z.object({
  reportId: z.string(),
  projectId: z.string(),
  title: z.string(),
  createdAt: z.string(),
  completionPercent: z.number().min(0).max(100),
  totalTasks: z.number().int().min(0),
  highlightsCount: z.number().int().min(0),
});

export type BuildReportInput = z.infer<typeof buildReportInputSchema>;
export type BuildReportOutput = z.infer<typeof buildReportOutputSchema>;

export const reportBuildHandler: TaskHandlerDefinition<BuildReportInput, BuildReportOutput> = {
  type: 'build_report',
  label: 'Build & Persist Report',
  description:
    'Validates an upstream aggregate_report payload and idempotently persists a Report document in MongoDB.',
  defaultInput: {},
  inputSchema: buildReportInputSchema,
  outputSchema: buildReportOutputSchema,
  async execute(ctx) {
    const upstreamAggregate = ctx.upstreamResults.find((r) => r.handlerType === 'aggregate_report');
    if (!upstreamAggregate) {
      throw new Error('build_report requires an upstream aggregate_report dependency');
    }
    const aggregated = aggregateReportOutputSchema.parse(upstreamAggregate.output);

    if (ctx.signal.aborted) {
      throw new Error('Execution aborted before persisting report');
    }

    await ctx.reportProgress(50, 'Persisting validated report artifact to MongoDB');
    const title = ctx.input.reportTitle ?? aggregated.title;
    const projectOid = toObjectId(ctx.projectId, 'projectId');
    const taskOid = toObjectId(ctx.taskId, 'taskId');

    // Upsert keyed on (taskId, executionId) keeps persistence idempotent on retry of the same execution.
    const report = await Report.findOneAndUpdate(
      { taskId: taskOid, executionId: ctx.executionId },
      {
        $setOnInsert: {
          projectId: projectOid,
          taskId: taskOid,
          executionId: ctx.executionId,
          title,
          summary: aggregated.summary,
          snapshot: aggregated.snapshot,
          metrics: aggregated.metrics,
          highlights: aggregated.highlights,
          recommendations: aggregated.recommendations,
          generatedByWorkerId: ctx.workerId,
        },
      },
      { upsert: true, returnDocument: 'after' }
    );

    if (!report) {
      throw new Error('Failed to persist report document');
    }

    await ctx.reportProgress(95, `Persisted report ${report._id.toString()}`);
    return {
      reportId: report._id.toString(),
      projectId: report.projectId.toString(),
      title: report.title,
      createdAt: report.createdAt.toISOString(),
      completionPercent: aggregated.metrics.completionPercent,
      totalTasks: aggregated.metrics.totalTasks,
      highlightsCount: aggregated.highlights.length,
    };
  },
};
