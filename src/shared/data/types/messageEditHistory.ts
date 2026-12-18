import * as z from 'zod';

import { QuoteFieldsSchema } from './message';

/** Maximum number of prior text revisions retained per in-place edited user message. */
export const MAX_MESSAGE_EDIT_HISTORY = 20;

export const MessageEditRevisionSchema = z.strictObject({
  revision: z.number().int().nonnegative(),
  text: z.string().min(1),
  quoteFields: QuoteFieldsSchema.optional(),
  editedAt: z.number().int().nonnegative(),
});
export type MessageEditRevision = z.infer<typeof MessageEditRevisionSchema>;

/** Prior text revisions recorded when a user message is edited in place (oldest first). */
export const MessageEditHistorySchema = z
  .array(MessageEditRevisionSchema)
  .min(1)
  .max(MAX_MESSAGE_EDIT_HISTORY);
export type MessageEditHistory = z.infer<typeof MessageEditHistorySchema>;

/** Malformed edit history metadata must never hide the owning message. */
export function readMessageEditHistory(value: unknown): MessageEditHistory | undefined {
  const parsed = MessageEditHistorySchema.safeParse(value);
  return parsed.success ? parsed.data : undefined;
}

/** Keep the original and the newest edits without renumbering retained revisions. */
export function appendMessageEditRevision(
  existing: readonly MessageEditRevision[] | undefined,
  snapshot: Omit<MessageEditRevision, 'revision'>,
): MessageEditHistory {
  const revision = (existing?.at(-1)?.revision ?? -1) + 1;
  const next = [...(existing ?? []), { ...snapshot, revision }];
  if (next.length > MAX_MESSAGE_EDIT_HISTORY) next.splice(1, 1);
  return next;
}
