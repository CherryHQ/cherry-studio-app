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

import type { CherryDataPartTypes } from '../uiParts';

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

/** Mobile-owned persisted message statistics. */
export { MessageRuntimeTimingSchema, MessageStatsSchema } from '../messageStats';
export type {
  MessageProviderPerformance,
  MessageRuntimeSpan,
  MessageRuntimeStatsInput,
  MessageRuntimeTiming,
  MessageStats,
} from '../messageStats';
