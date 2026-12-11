/**
 * Agent Protocol observation: the live Session snapshot and the event deltas
 * a subscriber composes over it.
 */

import * as z from 'zod';

import { AgentPendingQuestionSchema } from './userQuestion';
import {
  AgentApprovalViewSchema,
  AgentCapabilitiesSchema,
  AgentMessagePartSchema,
  AgentMessageViewSchema,
  AgentSessionViewSchema,
  AgentToolInputPreviewSchema,
  AgentTurnViewSchema,
  AgentViewSchema,
} from './views';

export const AgentMessageDeltaSchema = z.discriminatedUnion('op', [
  z.strictObject({
    op: z.literal('part.add'),
    index: z.number().int().nonnegative(),
    part: AgentMessagePartSchema,
  }),
  z.strictObject({
    op: z.literal('text.append'),
    partId: z.string().min(1),
    text: z.string(),
  }),
  z.strictObject({
    op: z.literal('tool.input.preview'),
    partId: z.string().min(1),
    preview: AgentToolInputPreviewSchema,
  }),
  z.strictObject({
    op: z.literal('part.replace'),
    part: AgentMessagePartSchema,
  }),
]);
export type AgentMessageDelta = z.infer<typeof AgentMessageDeltaSchema>;

export const AgentContextStatusSchema = z.enum(['compacting', 'compaction-failed']).nullable();

/** Current retained context, anchored to the answer of its newest placed input. */
export const AgentContextUsageSchema = z.strictObject({
  messageId: z.string().min(1),
  tokens: z.number().finite().nonnegative(),
  /** Recovery without a working copy cannot provide a fresh provider measurement. */
  estimated: z.boolean().optional(),
  /** The selected answer has an execution copy that can be compacted. */
  canCompact: z.boolean().optional(),
  /** Compaction status of the working copy that owns this answer. */
  contextStatus: AgentContextStatusSchema.optional(),
});
export type AgentContextUsage = z.infer<typeof AgentContextUsageSchema>;

export const AgentQueuedInputSchema = z.strictObject({
  turnId: z.string().min(1),
  userMessage: AgentMessageViewSchema,
  assistantMessageId: z.string().min(1),
});
export type AgentQueuedInput = z.infer<typeof AgentQueuedInputSchema>;

export const AgentEventSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('queue.updated'), inputs: z.array(AgentQueuedInputSchema) }),
  z.strictObject({ type: z.literal('context.updated'), status: AgentContextStatusSchema }),
  z.strictObject({
    type: z.literal('context.usage.updated'),
    usages: z.array(AgentContextUsageSchema),
  }),
  z.strictObject({
    type: z.literal('runtime.failed'),
    /** A failure without a reason can retry opening the same Session. */
    reason: z.enum(['session-isolated', 'storage-unavailable']).optional(),
  }),
  z.strictObject({ type: z.literal('runtime.recovered') }),
  z.strictObject({
    type: z.literal('question.updated'),
    question: AgentPendingQuestionSchema.nullable(),
  }),
  z.strictObject({ type: z.literal('session.updated'), session: AgentSessionViewSchema }),
  z.strictObject({ type: z.literal('turn.updated'), turn: AgentTurnViewSchema }),
  z.strictObject({ type: z.literal('message.created'), message: AgentMessageViewSchema }),
  z.strictObject({
    type: z.literal('message.delta'),
    messageId: z.string().min(1),
    delta: AgentMessageDeltaSchema,
  }),
  z.strictObject({ type: z.literal('message.finalized'), message: AgentMessageViewSchema }),
  z.strictObject({ type: z.literal('message.edited'), message: AgentMessageViewSchema }),
  /** One settled turn left the transcript; its rows are gone, not superseded. */
  z.strictObject({
    type: z.literal('turn.deleted'),
    turnId: z.string().min(1),
    messageIds: z.array(z.string().min(1)).min(1),
  }),
  /** One answer branch was removed; other answers can still share its turn. */
  z.strictObject({
    type: z.literal('messages.deleted'),
    messageIds: z.array(z.string().min(1)).min(1),
  }),
  z.strictObject({ type: z.literal('approval.requested'), approval: AgentApprovalViewSchema }),
  z.strictObject({ type: z.literal('approval.resolved'), approval: AgentApprovalViewSchema }),
]);
export type AgentEvent = z.infer<typeof AgentEventSchema>;

/**
 * Live state composed over persisted messages. Only the active turn's rows are
 * repeated for route handoff; older transcript pagination remains a data read.
 */
export const AgentSessionSnapshotSchema = z.strictObject({
  agent: AgentViewSchema,
  session: AgentSessionViewSchema,
  capabilities: AgentCapabilitiesSchema,
  activeTurn: AgentTurnViewSchema.nullable(),
  queuedInputs: z.array(AgentQueuedInputSchema),
  activeUserMessage: AgentMessageViewSchema.nullable(),
  hasHistoryBeforeActiveTurn: z.boolean().nullable(),
  streamingMessage: AgentMessageViewSchema.nullable(),
  /** Other rows of active turns, including settled answers omitted from settled history. */
  additionalMessages: z.array(AgentMessageViewSchema).optional(),
  pendingApprovals: z.array(AgentApprovalViewSchema),
  pendingQuestion: AgentPendingQuestionSchema.nullable(),
  contextStatus: AgentContextStatusSchema.optional(),
  /** One current context per working copy; the selected branch chooses its matching answer. */
  contextUsages: z.array(AgentContextUsageSchema).optional(),
});
export type AgentSessionSnapshot = z.infer<typeof AgentSessionSnapshotSchema>;

export type AgentSessionObservation = {
  snapshot: AgentSessionSnapshot;
  unsubscribe(): void;
};
