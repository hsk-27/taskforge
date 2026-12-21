import type { z } from 'zod';

export function parseInput<TSchema extends z.ZodTypeAny>(
  schema: TSchema,
  data: unknown
): z.output<TSchema> {
  return schema.parse(data);
}
