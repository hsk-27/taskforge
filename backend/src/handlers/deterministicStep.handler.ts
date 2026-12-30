import { z } from 'zod';
import type { TaskHandlerDefinition } from './types.js';

export const deterministicStepInputSchema = z
  .object({
    label: z.string().trim().min(1).max(120).optional(),
    delayMs: z.number().int().min(0).max(15_000).optional().default(0),
    failOnAttempts: z.array(z.number().int().min(1).max(10)).max(10).optional().default([]),
    failMessage: z.string().trim().min(1).max(300).optional(),
  })
  .strict();

export const deterministicStepOutputSchema = z.object({
  label: z.string(),
  attempt: z.number().int().min(1),
  executionId: z.string(),
  completedAt: z.string(),
  upstreamCount: z.number().int().min(0),
});

export type DeterministicStepInput = z.infer<typeof deterministicStepInputSchema>;
export type DeterministicStepOutput = z.infer<typeof deterministicStepOutputSchema>;

function abortableSleep(ms: number, signal: AbortSignal): Promise<void> {
  if (ms <= 0) {
    return Promise.resolve();
  }
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new Error('Execution aborted'));
      return;
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new Error('Execution aborted'));
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

export const deterministicStepHandler: TaskHandlerDefinition<
  DeterministicStepInput,
  DeterministicStepOutput
> = {
  type: 'deterministic_step',
  label: 'Deterministic Step',
  description:
    'Bounded, abortable workflow step with optional delay and deterministic failure attempts for testing retries, blocking, and replay.',
  defaultInput: { label: 'step', delayMs: 250, failOnAttempts: [] },
  inputSchema: deterministicStepInputSchema,
  outputSchema: deterministicStepOutputSchema,
  async execute(ctx) {
    const label = ctx.input.label ?? 'step';
    await ctx.reportProgress(15, `Running deterministic step "${label}" (attempt ${ctx.attempt})`);

    if (ctx.input.delayMs > 0) {
      const half = Math.floor(ctx.input.delayMs / 2);
      await abortableSleep(half, ctx.signal);
      await ctx.reportProgress(55, `Halfway through "${label}"`);
      await abortableSleep(ctx.input.delayMs - half, ctx.signal);
    }

    if (ctx.signal.aborted) {
      throw new Error(`Step "${label}" aborted after losing lease or shutdown`);
    }

    if (ctx.input.failOnAttempts.includes(ctx.attempt)) {
      throw new Error(
        ctx.input.failMessage ?? `Deterministic failure configured for attempt ${ctx.attempt}`
      );
    }

    await ctx.reportProgress(95, `Step "${label}" succeeded`);
    return {
      label,
      attempt: ctx.attempt,
      executionId: ctx.executionId,
      completedAt: new Date().toISOString(),
      upstreamCount: ctx.upstreamResults.length,
    };
  },
};
