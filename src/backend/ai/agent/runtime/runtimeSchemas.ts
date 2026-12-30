import { z } from 'zod';

import type { RuntimeContextCheckpoint, RuntimeJsonValue, RuntimeOptions } from './types';

/** Application choices restored for durable provider requests; credentials are deliberately absent. */
export const RuntimeOptionsSchema: z.ZodType<RuntimeOptions> = z.strictObject({
  reasoningEffort: z
    .enum([
      'default',
      'none',
      'auto',
      'off',
      'minimal',
      'low',
      'medium',
      'high',
      'xhigh',
      'max',
      'ultra',
    ])
    .optional(),
  maxOutputTokens: z.number().finite().optional(),
  temperature: z.number().finite().optional(),
});

export const RuntimeJsonValueSchema: z.ZodType<RuntimeJsonValue> = z.json();

export const RuntimeContextCheckpointSchema: z.ZodType<RuntimeContextCheckpoint> = z
  .object({
    version: z.literal(1),
    anchorTurnId: z.string().min(1),
    promptMode: z.enum(['managed', 'raw']).optional(),
    summaryBoundaryUserMessageId: z.string().min(1).optional(),
    replayFromUserMessageId: z.string().min(1).optional(),
    payload: RuntimeJsonValueSchema,
  })
  .strict()
  .refine(
    ({ promptMode, summaryBoundaryUserMessageId: summary, replayFromUserMessageId: replay }) => {
      if (!promptMode) return !summary && !replay;
      return !summary || !replay || summary === replay;
    },
  );
