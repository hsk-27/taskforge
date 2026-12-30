import { AppError } from '../utils/errors.js';
import { deterministicStepHandler } from './deterministicStep.handler.js';
import { metricsCalculationHandler } from './metricsCalculation.handler.js';
import { projectSnapshotHandler } from './projectSnapshot.handler.js';
import { reportAggregationHandler } from './reportAggregation.handler.js';
import { reportBuildHandler } from './reportBuild.handler.js';
import {
  assertSerializedSizeLimit,
  MAX_HANDLER_INPUT_BYTES,
  MAX_HANDLER_OUTPUT_BYTES,
  type HandlerType,
  type TaskHandlerDefinition,
} from './types.js';

const HANDLER_MAP = new Map<HandlerType, TaskHandlerDefinition<unknown, unknown>>([
  [projectSnapshotHandler.type, projectSnapshotHandler as TaskHandlerDefinition<unknown, unknown>],
  [
    metricsCalculationHandler.type,
    metricsCalculationHandler as TaskHandlerDefinition<unknown, unknown>,
  ],
  [
    reportAggregationHandler.type,
    reportAggregationHandler as TaskHandlerDefinition<unknown, unknown>,
  ],
  [reportBuildHandler.type, reportBuildHandler as TaskHandlerDefinition<unknown, unknown>],
  [
    deterministicStepHandler.type,
    deterministicStepHandler as TaskHandlerDefinition<unknown, unknown>,
  ],
]);

export function getRegisteredHandler(handlerType: string): TaskHandlerDefinition<unknown, unknown> | null {
  return HANDLER_MAP.get(handlerType as HandlerType) ?? null;
}

export function listHandlerMetadata() {
  return Array.from(HANDLER_MAP.values()).map((def) => ({
    type: def.type,
    label: def.label,
    description: def.description,
    defaultInput: def.defaultInput,
  }));
}

export function validateHandlerInput(
  handlerType: string | null,
  rawInput: unknown
): Record<string, unknown> | null {
  if (handlerType === null) {
    if (rawInput !== undefined && rawInput !== null) {
      throw new AppError(
        400,
        'INVALID_HANDLER_INPUT',
        'Planning-only tasks without a handlerType cannot define an inputPayload'
      );
    }
    return null;
  }

  const handler = getRegisteredHandler(handlerType);
  if (!handler) {
    throw new AppError(
      400,
      'UNKNOWN_HANDLER_TYPE',
      `Handler type "${handlerType}" is not registered`
    );
  }

  const candidate = rawInput === undefined || rawInput === null ? {} : rawInput;
  if (typeof candidate !== 'object' || Array.isArray(candidate)) {
    throw new AppError(
      400,
      'INVALID_HANDLER_INPUT',
      `Input payload for "${handlerType}" must be a JSON object`
    );
  }

  try {
    assertSerializedSizeLimit(candidate, MAX_HANDLER_INPUT_BYTES, 'inputPayload');
  } catch (err) {
    throw new AppError(400, 'PAYLOAD_TOO_LARGE', (err as Error).message);
  }

  const parsed = handler.inputSchema.safeParse(candidate);
  if (!parsed.success) {
    throw new AppError(
      400,
      'INVALID_HANDLER_INPUT',
      `Invalid input payload for handler "${handlerType}"`,
      parsed.error.issues.map((issue) => ({
        path: issue.path.join('.'),
        message: issue.message,
      }))
    );
  }

  return parsed.data as Record<string, unknown>;
}

export function validateHandlerOutput(handlerType: string, rawOutput: unknown): unknown {
  const handler = getRegisteredHandler(handlerType);
  if (!handler) {
    throw new Error(`Handler type "${handlerType}" is not registered`);
  }
  const parsed = handler.outputSchema.parse(rawOutput);
  assertSerializedSizeLimit(parsed, MAX_HANDLER_OUTPUT_BYTES, 'outputResult');
  return parsed;
}
