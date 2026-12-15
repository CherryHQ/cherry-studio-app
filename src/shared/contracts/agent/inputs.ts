/**
 * Agent Protocol operation inputs, validated by the Host at the boundary.
 */

import { ReasoningEffortOptionSchema } from '@cherrystudio/universal/types/aiSdk';
import * as z from 'zod';

import { UniqueModelIdSchema } from '@/shared/data/types/model';
import { SkillActionSchema, SkillIdSchema } from '@/shared/data/types/skill';
import { VoiceConversationTurnSchema } from '@/shared/data/types/uiParts';

import { AgentImageGenerationSchema, AgentInputPartsSchema } from './views';

/** Operation inputs, validated by the Host at the protocol boundary. */
export const AgentRenameSessionInputSchema = z.strictObject({
  sessionId: z.string().min(1),
  name: z.string().min(1),
});
export const AgentDeleteSessionInputSchema = z.strictObject({
  sessionId: z.string().min(1),
});
export const AgentReadReasoningInputSchema = z.strictObject({
  sessionId: z.string().min(1),
  messageId: z.string().min(1),
  partId: z.string().min(1),
});
export type AgentReadReasoningInput = z.infer<typeof AgentReadReasoningInputSchema>;

export const AgentReadToolOutputInputSchema = z.strictObject({
  sessionId: z.string().min(1),
  messageId: z.string().min(1),
  toolCallId: z.string(),
  partId: z.string().min(1).optional(),
});
export type AgentReadToolOutputInput = z.infer<typeof AgentReadToolOutputInputSchema>;
/**
 * Further models answering the same question in parallel. Each answer is an
 * ordinary assistant message in the same multi-model sibling group.
 */
export const AgentAdditionalReplySchema = z.strictObject({
  modelId: UniqueModelIdSchema,
  assistantMessageId: z.string().min(1),
});
/** Models answering one question in parallel, the composer's own model included. */
export const MAX_PARALLEL_ANSWERS = 8;
export const AgentAdditionalRepliesSchema = z
  .array(AgentAdditionalReplySchema)
  .min(1)
  .max(MAX_PARALLEL_ANSWERS - 1);
export type AgentAdditionalReply = z.infer<typeof AgentAdditionalReplySchema>;

export const AgentSubmitMessageInputSchema = z.strictObject({
  sessionId: z.string().min(1),
  /** Allocated once by the send action and reused for display and persistence. */
  userMessageId: z.string().min(1),
  assistantMessageId: z.string().min(1),
  parts: AgentInputPartsSchema,
  /** The model selected for this submission, independent of pending preference writes. */
  modelId: UniqueModelIdSchema.optional(),
  additionalReplies: AgentAdditionalRepliesSchema.optional(),
  /** Per-turn only; this value is never persisted back to the Agent. */
  reasoningEffort: ReasoningEffortOptionSchema.optional(),
  /** The model whose controls supplied the effort, if it was selected by the composer. */
  reasoningEffortModelId: UniqueModelIdSchema.optional(),
  imageGeneration: AgentImageGenerationSchema.optional(),
  /**
   * Skills the user selected explicitly in the composer. Each must be bound,
   * enabled, and user-invocable for this Agent; the Host loads their
   * instructions for this turn only and never persists the selection.
   */
  skillIds: z.array(SkillIdSchema).max(8).optional(),
  /** App-owned composer action; no installation occurs until the user sends the request. */
  skillAction: SkillActionSchema.optional(),
});
export type AgentSubmitMessageInput = z.infer<typeof AgentSubmitMessageInputSchema>;
export const AgentCreateSessionInputSchema = z.strictObject({
  agentId: z.string().min(1),
  sessionId: z.string().min(1),
  workspaceFolderId: z.uuid().optional(),
  sessionModelId: UniqueModelIdSchema.optional(),
});
export type AgentCreateSessionInput = z.infer<typeof AgentCreateSessionInputSchema>;

export const AgentRecordExternalContextInputSchema = z.strictObject({
  sessionId: z.string().min(1),
  messageId: z.string().min(1),
  turns: z.array(VoiceConversationTurnSchema).min(1),
  startedAt: z.number().int().nonnegative().optional(),
  endedAt: z.number().int().nonnegative().optional(),
  durationMs: z.number().int().nonnegative().optional(),
  modelName: z.string().min(1).optional(),
});
export type AgentRecordExternalContextInput = z.infer<typeof AgentRecordExternalContextInputSchema>;

export const AgentStartSessionInputSchema = z.strictObject({
  agentId: z.string().min(1),
  /** Optional workspace chosen before sending the first message. */
  workspaceFolderId: z.uuid().optional(),
  /** A single-model choice made in the draft, saved with the new Session. */
  sessionModelId: UniqueModelIdSchema.optional(),
  sessionId: z.string().min(1),
  userMessageId: z.string().min(1),
  assistantMessageId: z.string().min(1),
  parts: AgentInputPartsSchema,
  /** First reply's model, which can differ from the Session's own choice. */
  modelId: UniqueModelIdSchema.optional(),
  additionalReplies: AgentAdditionalRepliesSchema.optional(),
  /** Per-turn only; this value is never persisted back to the Agent. */
  reasoningEffort: ReasoningEffortOptionSchema.optional(),
  reasoningEffortModelId: UniqueModelIdSchema.optional(),
  imageGeneration: AgentImageGenerationSchema.optional(),
  /**
   * Skills the user selected explicitly in the composer. Each must be bound,
   * enabled, and user-invocable for this Agent; the Host loads their
   * instructions for this turn only and never persists the selection.
   */
  skillIds: z.array(SkillIdSchema).max(8).optional(),
  /** App-owned composer action; no installation occurs until the user sends the request. */
  skillAction: SkillActionSchema.optional(),
});
export type AgentStartSessionInput = z.infer<typeof AgentStartSessionInputSchema>;
export const AgentForkSessionInputSchema = z.strictObject({
  sessionId: z.string().min(1),
  /** Inclusive fork point; its turn must already be terminal. */
  fromMessageId: z.string().min(1),
  /**
   * Title for the new Session, defaulting to the source's. The client supplies
   * it because any derived wording is localized copy, and the Host has no
   * locale: it never composes user-visible text.
   */
  name: z.string().min(1).max(255).optional(),
});
export type AgentForkSessionInput = z.infer<typeof AgentForkSessionInputSchema>;
/**
 * Deletion is turn-scoped. A transcript replays `tool-call` and `tool-result`
 * as a pair. A selected alternative is removed with its complete descendant
 * messages; a question with one answer retains the existing turn deletion.
 */
export const AgentDeleteTurnInputSchema = z.strictObject({
  sessionId: z.string().min(1),
  turnId: z.string().min(1),
  /** With alternative answers, remove only this answer and its descendants. */
  messageId: z.string().min(1).optional(),
});
export type AgentDeleteTurnInput = z.infer<typeof AgentDeleteTurnInputSchema>;
/** Moves the Session's selected leaf into the branch that contains `messageId`. */
export const AgentSelectMessageInputSchema = z.strictObject({
  sessionId: z.string().min(1),
  messageId: z.string().min(1),
});
export type AgentSelectMessageInput = z.infer<typeof AgentSelectMessageInputSchema>;
export const AgentRetryMessageInputSchema = z.strictObject({
  sessionId: z.string().min(1),
  messageId: z.string().min(1),
  /** Answers with this model instead of the original one, always as a sibling answer. */
  modelId: UniqueModelIdSchema.optional(),
});
export type AgentRetryMessageInput = z.infer<typeof AgentRetryMessageInputSchema>;
export const AgentEditUserMessageInputSchema = z.strictObject({
  sessionId: z.string().min(1),
  /** The settled user row the edited question branches from; it stays in the tree. */
  messageId: z.string().min(1),
  /**
   * The replacement question text. The Host derives the new input from the
   * stored parts, not from client parts: inline references are remapped onto
   * the edited text and carried file parts stay attached.
   */
  text: z.string().min(1),
  /** Optional override for this edit while a conversation model selection is being saved. */
  modelId: UniqueModelIdSchema.optional(),
  additionalReplies: AgentAdditionalRepliesSchema.optional(),
  /** Per-turn only; this value is never persisted back to the Agent. */
  reasoningEffort: ReasoningEffortOptionSchema.optional(),
  reasoningEffortModelId: UniqueModelIdSchema.optional(),
  imageGeneration: AgentImageGenerationSchema.optional(),
  /**
   * Skills the user selected explicitly in the composer. Each must be bound,
   * enabled, and user-invocable for this Agent; the Host loads their
   * instructions for this turn only and never persists the selection.
   */
  skillIds: z.array(SkillIdSchema).max(8).optional(),
  /** App-owned composer action; no installation occurs until the user sends the request. */
  skillAction: SkillActionSchema.optional(),
});
export type AgentEditUserMessageInput = z.infer<typeof AgentEditUserMessageInputSchema>;
const AgentReplyPartEditSchema = z.strictObject({
  /** A text part of the answer; reasoning, files and tool receipts are not editable. */
  id: z.string().min(1),
  /** The part's current text, rejecting an edit of text that changed meanwhile. */
  expectedText: z.string().min(1),
  text: z
    .string()
    .max(1_000_000)
    .refine((text) => text.trim().length > 0),
});
export type AgentReplyPartEdit = z.infer<typeof AgentReplyPartEditSchema>;
/** Optimistic edits of a successful answer's text parts. */
export const AgentEditMessageInputSchema = z.strictObject({
  sessionId: z.string().min(1),
  messageId: z.string().min(1),
  parts: z
    .array(AgentReplyPartEditSchema)
    .min(1)
    .refine((parts) => new Set(parts.map((part) => part.id)).size === parts.length),
});
export type AgentEditMessageInput = z.infer<typeof AgentEditMessageInputSchema>;
export const AgentCancelTurnInputSchema = z.strictObject({
  sessionId: z.string().min(1),
  turnId: z.string().min(1),
  /** Stops one answer of a multi-model question; omitted, every answer of the turn stops. */
  messageId: z.string().min(1).optional(),
});
export const AgentCancelSubmissionInputSchema = z.strictObject({
  sessionId: z.string().min(1),
});
export const AgentRespondApprovalInputSchema = z.strictObject({
  sessionId: z.string().min(1),
  turnId: z.string().min(1),
  approvalId: z.string().min(1),
  decision: z.enum(['approve', 'deny']),
});
