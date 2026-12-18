import type {
  DataUIPart,
  DynamicToolUIPart,
  FileUIPart,
  ReasoningUIPart,
  TextUIPart,
  UIDataTypes,
  UIMessagePart,
  UITools,
} from 'ai';
import * as z from 'zod';

import type { CherryDataPartTypes } from './uiParts';

/** Presentation part vocabulary shared by Agent projection and message renderers. */
export type CherryMessagePart = UIMessagePart<CherryDataPartTypes, UITools>;

export type {
  DataUIPart,
  DynamicToolUIPart,
  FileUIPart,
  ReasoningUIPart,
  TextUIPart,
  UIDataTypes,
  UIMessagePart,
  UITools,
};

export function coerceSearchRole<TRole extends string>(
  role: string,
  allowedRoles: readonly TRole[],
): TRole | undefined {
  return allowedRoles.includes(role as TRole) ? (role as TRole) : undefined;
}

export const MessageStatusSchema = z.enum(['pending', 'success', 'error', 'paused']);
export type MessageStatus = z.infer<typeof MessageStatusSchema>;

/** Quote snapshots are shared by the live message, prior edits and submission contracts. */
export const MessageQuoteSchema = z.strictObject({
  id: z.string().refine((id) => id.trim().length > 0, 'Quote id must be nonempty.'),
  sourceMessageId: z.uuid(),
  text: z.string().refine((text) => text.trim().length > 0, 'Quote snapshot must be readable.'),
  reference: z
    .strictObject({ label: z.string().min(1), offset: z.number().int().nonnegative() })
    .optional(),
});
export type MessageQuote = z.infer<typeof MessageQuoteSchema>;
export const QuoteAuthorSchema = z.strictObject({
  role: z.literal('assistant'),
  name: z.string().optional(),
});
export type QuoteAuthor = z.infer<typeof QuoteAuthorSchema>;
export const quoteFields = {
  quotes: z.array(MessageQuoteSchema).min(1).optional(),
  quoteAuthor: QuoteAuthorSchema.optional(),
};
export type QuoteFields = { quotes?: MessageQuote[]; quoteAuthor?: QuoteAuthor };

export function hasQuotePair(part: QuoteFields): boolean {
  return Boolean(part.quotes) === Boolean(part.quoteAuthor);
}

/** A present but empty snapshot explicitly removes the previous quotes. */
export const QuoteFieldsSchema = z.strictObject(quoteFields).refine(hasQuotePair, {
  message: 'Quote and author must occur together.',
});

/** Mobile-owned persisted message statistics. */
export { MessageRuntimeTimingSchema, MessageStatsSchema } from './messageStats';
export type {
  MessageProviderPerformance,
  MessageRuntimeSpan,
  MessageRuntimeStatsInput,
  MessageRuntimeTiming,
  MessageStats,
} from './messageStats';
