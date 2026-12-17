import * as z from 'zod';

/** Maximum number of prior text revisions retained per in-place edited user message. */
export const MAX_MESSAGE_EDIT_HISTORY = 20;

export const MessageEditRevisionSchema = z.strictObject({
  text: z.string().min(1),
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

/** Appends a prior text revision while enforcing the bounded retention window. */
export function appendMessageEditRevision(
  existing: readonly MessageEditRevision[] | undefined,
  revision: MessageEditRevision,
): MessageEditHistory {
  const next = [...(existing ?? []), revision];
  return next.length > MAX_MESSAGE_EDIT_HISTORY
    ? next.slice(next.length - MAX_MESSAGE_EDIT_HISTORY)
    : next;
}
