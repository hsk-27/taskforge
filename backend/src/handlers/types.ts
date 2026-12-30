import type { ZodType, ZodTypeDef } from 'zod';

export const MAX_HANDLER_INPUT_BYTES = 64 * 1024;
export const MAX_HANDLER_OUTPUT_BYTES = 128 * 1024;

export interface UpstreamTaskResult {
  taskId: string;
  title: string;
  handlerType: string | null;
  executionId: string | null;
  output: unknown;
}

export interface HandlerContext<TInput> {
  taskId: string;
  projectId: string;
  executionId: string;
  workerId: string;
  attempt: number;
  fencingGeneration: number;
  input: TInput;
  upstreamResults: UpstreamTaskResult[];
  signal: AbortSignal;
  reportProgress: (progress: number, message: string) => Promise<void>;
  log: (level: 'INFO' | 'WARN' | 'ERROR', message: string) => Promise<void>;
}

export interface TaskHandlerDefinition<TInput = unknown, TOutput = unknown> {
  type: HandlerType;
  label: string;
  description: string;
  defaultInput: Record<string, unknown>;
  inputSchema: ZodType<TInput, ZodTypeDef, unknown>;
  outputSchema: ZodType<TOutput, ZodTypeDef, unknown>;
  execute: (ctx: HandlerContext<TInput>) => Promise<TOutput>;
}

export const HANDLER_TYPES = [
  'project_snapshot',
  'calculate_metrics',
  'aggregate_report',
  'build_report',
  'deterministic_step',
] as const;

export type HandlerType = (typeof HANDLER_TYPES)[number];

export function isRegisteredHandlerType(value: string): value is HandlerType {
  return (HANDLER_TYPES as readonly string[]).includes(value);
}

export function assertSerializedSizeLimit(value: unknown, maxBytes: number, label: string): void {
  const bytes = Buffer.byteLength(JSON.stringify(value ?? null), 'utf8');
  if (bytes > maxBytes) {
    throw new Error(`${label} exceeds maximum allowed size (${bytes} > ${maxBytes} bytes)`);
  }
}
