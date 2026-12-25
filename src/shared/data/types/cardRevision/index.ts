import { z } from 'zod';

export const CardTargetSchema = z.strictObject({
  partId: z.string().min(1),
  blockKey: z.string().min(1),
  digest: z.string().length(64),
});
export type CardTarget = z.infer<typeof CardTargetSchema>;

// Only assistant-authored program text belongs in message metadata. Input values are device-local.
export const SavedCardRevisionSchema = z.strictObject({
  version: z.literal(1),
  patch: CardTargetSchema,
  content: z.string().max(8192),
  base: CardTargetSchema.extend({ messageId: z.string().min(1) }).optional(),
  inherit: z.array(z.string()),
});
export type SavedCardRevision = z.infer<typeof SavedCardRevisionSchema>;
