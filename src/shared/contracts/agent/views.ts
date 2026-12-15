import { ImageGenerationModeSchema, imageParamsSchema } from '@cherrystudio/provider-registry';
import * as z from 'zod';

import { McpAppReferenceSchema } from '@/shared/contracts/mcpApp';
import { McpModelContentSchema, McpResultSourceSchema } from '@/shared/contracts/mcpContent';
/**
 * Agent Protocol values: views of Agents, Sessions, turns, messages, approvals,
 * and failures. Every shape is JSON-safe and validated at the boundary; see
 * `./index.ts` for the protocol overview.
 */
import { CompactionAnchorDataSchema } from '@/shared/data/types/compaction';
import { MessageStatsSchema } from '@/shared/data/types/message';
import { MessageTranslationsSchema } from '@/shared/data/types/messageTranslation';
import { UniqueModelIdSchema } from '@/shared/data/types/model';
import { PluginTextReferenceSchema } from '@/shared/data/types/plugin';
import { SelectionTextReferenceSchema } from '@/shared/data/types/selectionReference';
import {
  SkillActionSchema,
  SkillActivationSchema,
  SkillTextReferenceSchema,
} from '@/shared/data/types/skill';
import { SshTextReferenceSchema } from '@/shared/data/types/ssh';
import { VoiceConversationTurnSchema } from '@/shared/data/types/uiParts';
import { TEXT_PREVIEW_MAX_CHARACTERS } from '@/shared/utils/textPreview';

import { AiFailureSnapshotSchema as AgentFailureSnapshotSchema } from '../aiFailure';
import { FileAttachmentIssueSchema, FileAttachmentReportSchema } from '../fileAttachment';
import { hasQuotePair, invalidQuoteCarriers, quoteFields } from './messageQuote';

export const JsonValueSchema: z.ZodType<JsonValue> = z.lazy(() =>
  z.union([
    z.null(),
    z.boolean(),
    z.number(),
    z.string(),
    z.array(JsonValueSchema),
    z.record(z.string(), JsonValueSchema),
  ]),
);
export type JsonValue =
  | null
  | boolean
  | number
  | string
  | JsonValue[]
  | { [key: string]: JsonValue };

export const AgentViewSchema = z.strictObject({
  id: z.string().min(1),
  name: z.string(),
});
export type AgentView = z.infer<typeof AgentViewSchema>;

const AgentBuiltInToolRefSchema = z.strictObject({
  source: z.literal('builtin'),
  capabilityId: z.string().min(1),
});
const AgentMcpToolRefSchema = z.strictObject({
  source: z.literal('mcp'),
  serverId: z.string().min(1),
  rawToolName: z.string().min(1),
});

export const AgentToolRefSchema = z.discriminatedUnion('source', [
  AgentBuiltInToolRefSchema,
  AgentMcpToolRefSchema,
]);
export type AgentToolRef = z.infer<typeof AgentToolRefSchema>;

export const AgentMessageToolRefSchema = z.discriminatedUnion('source', [
  AgentBuiltInToolRefSchema,
  AgentMcpToolRefSchema,
  z.strictObject({
    source: z.literal('meta'),
    name: z.string().min(1),
  }),
]);
export type AgentMessageToolRef = z.infer<typeof AgentMessageToolRefSchema>;

const AgentInferenceToolSnapshotSchema = z.strictObject({
  ref: AgentToolRefSchema,
  providerName: z.string(),
  displayName: z.string(),
  approval: z.enum(['auto', 'ask', 'deny']),
});

export const AgentImageGenerationSchema = z.strictObject({
  mode: ImageGenerationModeSchema,
  paramValues: imageParamsSchema,
});
export type AgentImageGeneration = z.infer<typeof AgentImageGenerationSchema>;

/** Immutable, credential-free facts used to construct one Agent Runtime request. */
export const AgentInferenceSnapshotV1Schema = z.strictObject({
  version: z.literal(1),
  model: z.strictObject({
    uniqueModelId: UniqueModelIdSchema,
    providerId: z.string().min(1),
    modelId: z.string().min(1),
    apiModelId: z.string().optional(),
    name: z.string(),
  }),
  imageGeneration: AgentImageGenerationSchema.optional(),
  reasoningEffort: z.string().min(1).optional(),
  parameters: z.strictObject({
    temperature: z.number().finite().optional(),
    maxOutputTokens: z.number().finite().optional(),
  }),
  tools: z.array(AgentInferenceToolSnapshotSchema),
});
export type AgentInferenceSnapshotV1 = z.infer<typeof AgentInferenceSnapshotV1Schema>;

export const AgentInferenceSnapshotSchema = AgentInferenceSnapshotV1Schema;
export type AgentInferenceSnapshot = z.infer<typeof AgentInferenceSnapshotSchema>;

/**
 * Read projection for persisted snapshots. Unknown versions remain available
 * as raw JSON instead of making the containing historical message unreadable.
 */
export const AgentInferenceSnapshotViewSchema = z.discriminatedUnion('status', [
  z.strictObject({
    status: z.literal('supported'),
    snapshot: AgentInferenceSnapshotSchema,
  }),
  z.strictObject({
    status: z.literal('unsupported'),
    raw: JsonValueSchema,
  }),
]);
export type AgentInferenceSnapshotView = z.infer<typeof AgentInferenceSnapshotViewSchema>;

export function readAgentInferenceSnapshot(value: unknown): AgentInferenceSnapshotView | null {
  if (value === null || value === undefined) {
    return null;
  }
  const raw = JsonValueSchema.parse(value);
  const parsed = AgentInferenceSnapshotSchema.safeParse(raw);
  return parsed.success
    ? { status: 'supported', snapshot: parsed.data }
    : { status: 'unsupported', raw };
}

export const AgentSessionViewSchema = z.strictObject({
  workspaceFolderId: z.string().min(1).nullable().optional(),
  id: z.string().min(1),
  agentId: z.string().min(1),
  model: UniqueModelIdSchema.nullable().optional(),
  name: z.string(),
  isNameManuallyEdited: z.boolean(),
  /**
   * Copied-message boundary after which the fork-origin divider is rendered.
   * Null for ordinary or pre-boundary Sessions, and cleared with fork lineage.
   */
  forkBoundaryMessageId: z.string().min(1).nullable(),
  /**
   * Fork provenance. Null for an ordinary Session, and reset to null when the
   * source Session is deleted, so a surviving fork never cites a Session the
   * user can no longer open.
   */
  forkedFromSessionId: z.string().min(1).nullable(),
  /**
   * Selected leaf of the message tree. The visible transcript and the next
   * submission's history are its ancestor chain. Null for an empty Session.
   */
  activeNodeId: z.string().min(1).nullable().optional(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type AgentSessionView = z.infer<typeof AgentSessionViewSchema>;

export { AiFailureReasonSchema as AgentFailureReasonSchema } from '../aiFailure';
export type {
  AiFailureReason as AgentFailureReason,
  AiFailureSnapshot as AgentFailureSnapshot,
} from '../aiFailure';
export { AiFailureSnapshotSchema as AgentFailureSnapshotSchema } from '../aiFailure';

export const AgentErrorViewSchema = z
  .strictObject({
    code: z.enum([
      'AGENT_NOT_FOUND',
      'AGENT_MODEL_NOT_CONFIGURED',
      'SESSION_NOT_FOUND',
      'MESSAGE_NOT_FOUND',
      'MESSAGE_UNREADABLE',
      'MESSAGE_CONFLICT',
      'SESSION_BUSY',
      'SESSION_RECOVERY_FAILED',
      'CAPABILITY_UNSUPPORTED',
      'TOOL_CALLING_UNSUPPORTED',
      'ATTACHMENT_INVALID',
      'ATTACHMENT_NO_TEXT',
      'ATTACHMENT_UNAVAILABLE',
      'ATTACHMENT_METADATA_MISMATCH',
      'APPROVAL_NOT_FOUND',
      'QUESTION_NOT_FOUND',
      'EXECUTION_UNAVAILABLE',
      'EXECUTION_FAILED',
      'CANCELLED',
      'INTERRUPTED',
    ]),
    /**
     * Diagnostic text for logs and the error detail sheet. User-facing copy is
     * derived from `code` and `failure.reasonCode`; renderers never localize
     * this string or show it inline.
     */
    message: z.string(),
    retryable: z.boolean(),
    /** Present on newly persisted execution failures; optional for historical rows. */
    failure: AgentFailureSnapshotSchema.optional(),
    attachmentIssue: FileAttachmentIssueSchema.optional(),
  })
  .superRefine((error, context) => {
    if (error.failure !== undefined && error.code !== 'EXECUTION_FAILED') {
      context.addIssue({
        code: 'custom',
        message: 'Only EXECUTION_FAILED may carry an execution failure snapshot.',
        path: ['failure'],
      });
    }
  });
export type AgentErrorView = z.infer<typeof AgentErrorViewSchema>;

/** One submitted user input creates one turn and one assistant response. */
export const AgentTurnViewSchema = z.strictObject({
  id: z.string().min(1),
  sessionId: z.string().min(1),
  status: z.enum([
    'running',
    'awaiting-approval',
    'awaiting-input',
    'cancelling',
    'completed',
    'failed',
    'cancelled',
    'interrupted',
  ]),
  assistantMessageId: z.string().min(1),
  error: AgentErrorViewSchema.nullable(),
  /** A provider attempt failed and is being retried; its error is not final. */
  isRetrying: z.boolean().optional(),
  /** Deadline for a scheduled retry backoff. */
  retryAt: z.iso.datetime().nullable().optional(),
  /** Repeated interruptions paused execution without settling the input. */
  isPaused: z.boolean().optional(),
  startedAt: z.iso.datetime(),
  endedAt: z.iso.datetime().nullable(),
});
export type AgentTurnView = z.infer<typeof AgentTurnViewSchema>;

/** Latest turn status in this Host generation, retained after the turn settles. */
export const AgentSessionStatusSchema = z
  .strictObject({
    turnId: AgentTurnViewSchema.shape.id,
    status: AgentTurnViewSchema.shape.status,
  })
  .readonly();
export type AgentSessionStatus = z.infer<typeof AgentSessionStatusSchema>;

export const AgentToolResultSchema = z.strictObject({
  mcpSource: McpResultSourceSchema.optional(),
  mcpApp: McpAppReferenceSchema.optional(),
  modelContent: McpModelContentSchema.optional(),
  value: JsonValueSchema,
  /** Host-issued compact model value; full value remains available for activity inspection. */
  modelValue: JsonValueSchema.optional(),
  artifacts: z.array(
    z.strictObject({
      ref: z.strictObject({
        kind: z.literal('managed-file'),
        fileEntryId: z.string().min(1),
      }),
      mediaType: z.string(),
      name: z.string(),
      kind: z.enum(['created', 'derived']),
    }),
  ),
});

export const DeferredToolResultRefSchema = z.strictObject({
  sessionId: z.string().min(1),
  messageId: z.string().min(1),
  toolCallId: z.string(),
  partId: z.string().min(1),
  byteLength: z.number().int().nonnegative(),
  excerpt: z.string().max(512).optional(),
});
export type DeferredToolResultRef = z.infer<typeof DeferredToolResultRefSchema>;

const summaryText = z.string().max(512).optional();
const summaryNumber = z.number().optional();
export const DeferredToolOutputSummarySchema = z.strictObject({
  id: summaryText,
  isError: z.boolean().optional(),
  status: summaryText,
  exitCode: summaryNumber,
  state: summaryText,
  error: summaryText,
  filename: summaryText,
  lineCount: summaryNumber,
  startLine: summaryNumber,
  totalLines: summaryNumber,
  characterCount: summaryNumber,
  offset: summaryNumber,
  totalCharacters: summaryNumber,
  code: summaryText,
  replacements: summaryNumber,
  size: summaryNumber,
  name: summaryText,
  hasErrorMessage: z.boolean().optional(),
  hasScriptOutput: z.boolean().optional(),
  toolSearchResultCount: z.number().int().nonnegative().optional(),
  catalogTotal: summaryNumber,
});
export type DeferredToolOutputSummary = z.infer<typeof DeferredToolOutputSummarySchema>;

export const DeferredToolOutputSchema = z.strictObject({
  $deferredToolResult: DeferredToolResultRefSchema,
  artifacts: AgentToolResultSchema.shape.artifacts,
  mcpSource: McpResultSourceSchema.optional(),
  mcpApp: McpAppReferenceSchema.optional(),
  summary: DeferredToolOutputSummarySchema.optional(),
});
export type DeferredToolOutput = z.infer<typeof DeferredToolOutputSchema>;

export function isDeferredToolOutput(value: unknown): value is DeferredToolOutput {
  return (
    typeof value === 'object' &&
    value !== null &&
    '$deferredToolResult' in value &&
    DeferredToolOutputSchema.safeParse(value).success
  );
}

const TERMINAL_TOOL_STATES = new Set(['output-available', 'denied', 'error', 'interrupted']);

const DeniedToolResultSchema = z.strictObject({
  value: z.strictObject({ status: z.literal('denied'), reason: z.string() }),
  artifacts: z.tuple([]),
});
const ErrorToolResultSchema = z.strictObject({
  value: z.strictObject({
    status: z.literal('error'),
    error: z.strictObject({ code: z.string(), message: z.string(), retryable: z.boolean() }),
    details: JsonValueSchema.optional(),
  }),
  artifacts: z.tuple([]),
});
const InterruptedToolResultSchema = z.strictObject({
  value: z.strictObject({ status: z.literal('interrupted'), reason: z.string() }),
  artifacts: z.tuple([]),
});

export const AgentToolInputPreviewSchema = z.strictObject({
  text: z.string().max(TEXT_PREVIEW_MAX_CHARACTERS),
  truncated: z.boolean(),
  name: z.string().max(255).optional(),
});
export type AgentToolInputPreview = z.infer<typeof AgentToolInputPreviewSchema>;

export const AgentToolProgressSchema = z.strictObject({
  calls: z.array(
    z.strictObject({
      id: z.string(),
      name: z.string(),
      /** Display name of a tool the app has no translated title for, such as an MCP tool. */
      title: z.string().optional(),
      args: z.string().max(1000),
      status: z.enum(['pending', 'running', 'ok', 'error', 'interrupted']),
    }),
  ),
});
export type AgentToolProgress = z.infer<typeof AgentToolProgressSchema>;

const AgentToolMessagePartSchema = z
  .strictObject({
    id: z.string().min(1),
    type: z.literal('dynamic-tool'),
    toolCallId: z.string(),
    parentToolCallId: z.string().min(1).optional(),
    toolRef: AgentMessageToolRefSchema,
    toolName: z.string(),
    title: z.string(),
    state: z.enum([
      'input-streaming',
      'input-available',
      'awaiting-approval',
      'running',
      'output-available',
      'denied',
      'error',
      'interrupted',
    ]),
    input: JsonValueSchema.optional(),
    inputPreview: AgentToolInputPreviewSchema.optional(),
    progress: AgentToolProgressSchema.optional(),
    output: JsonValueSchema.optional(),
    approvalId: z.string().optional(),
    error: AgentErrorViewSchema.optional(),
  })
  .superRefine((part, context) => {
    if (!TERMINAL_TOOL_STATES.has(part.state)) {
      return;
    }
    const outputSchema =
      part.state === 'denied'
        ? DeniedToolResultSchema
        : part.state === 'error'
          ? ErrorToolResultSchema
          : part.state === 'interrupted'
            ? InterruptedToolResultSchema
            : AgentToolResultSchema;
    if (
      (part.state === 'output-available' || part.state === 'error') &&
      isDeferredToolOutput(part.output)
    )
      return;
    if (!outputSchema.safeParse(part.output).success) {
      context.addIssue({
        code: 'custom',
        message: 'Terminal tool output must be a RuntimeToolResult JSON projection.',
        path: ['output'],
      });
    }
  });

export const AgentMessagePartSchema = z.discriminatedUnion('type', [
  z.strictObject({
    id: z.string().min(1),
    type: z.literal('data-voice-conversation'),
    data: z.strictObject({
      turns: z.array(VoiceConversationTurnSchema).min(1),
      startedAt: z.number().int().nonnegative().optional(),
      endedAt: z.number().int().nonnegative().optional(),
      durationMs: z.number().int().nonnegative().optional(),
      modelName: z.string().min(1).optional(),
    }),
  }),
  z.strictObject({
    id: z.string().min(1),
    type: z.literal('data-search-suggestions'),
    data: z.strictObject({ html: z.string().max(100_000) }),
  }),
  z.strictObject({
    id: z.string().min(1),
    type: z.literal('source-url'),
    sourceId: z.string().min(1),
    url: z.url({ protocol: /^https?$/ }),
    title: z.string().optional(),
  }),
  z.strictObject({
    id: z.string().min(1),
    type: z.literal('data-compaction-anchor'),
    data: CompactionAnchorDataSchema,
  }),
  z
    .strictObject({
      id: z.string().min(1),
      type: z.literal('text'),
      text: z.string(),
      ...quoteFields,
      pluginReferences: z.array(PluginTextReferenceSchema).optional(),
      skillReferences: z.array(SkillTextReferenceSchema).optional(),
      selectionReferences: z.array(SelectionTextReferenceSchema).optional(),
      sshReferences: z.array(SshTextReferenceSchema).optional(),
      skillSelections: z.array(SkillActivationSchema).max(8).optional(),
      skillAction: SkillActionSchema.optional(),
      state: z.enum(['streaming', 'done']),
    })
    .refine(hasQuotePair, { message: 'Quote and author must occur together.' }),
  z.strictObject({
    id: z.string().min(1),
    type: z.literal('reasoning'),
    text: z.string(),
    /** Status-only list parts omit text while retaining whether full reading content exists. */
    hasText: z.boolean().optional(),
    pluginReferences: z.array(PluginTextReferenceSchema).optional(),
    skillReferences: z.array(SkillTextReferenceSchema).optional(),
    selectionReferences: z.array(SelectionTextReferenceSchema).optional(),
    skillSelections: z.array(SkillActivationSchema).max(8).optional(),
    skillAction: SkillActionSchema.optional(),
    state: z.enum(['streaming', 'done']),
  }),
  z.strictObject({
    id: z.string().min(1),
    type: z.literal('file'),
    fileEntryId: z.string().min(1),
    mediaType: z.string(),
    filename: z.string().optional(),
    purpose: z.enum(['input-attachment', 'artifact']),
    attachmentReport: FileAttachmentReportSchema.optional(),
  }),
  AgentToolMessagePartSchema,
  z.strictObject({
    id: z.string().min(1),
    type: z.literal('data-error'),
    data: AgentErrorViewSchema,
  }),
]);
export type AgentMessagePart = z.infer<typeof AgentMessagePartSchema>;

/** Full text for one consecutive reasoning phase, requested outside status-only list messages. */
export const AgentReasoningDetailSchema = z.strictObject({
  text: z.string(),
  state: z.enum(['streaming', 'done']),
});
export type AgentReasoningDetail = z.infer<typeof AgentReasoningDetailSchema>;

export const AgentToolOutputDetailSchema = z.strictObject({ output: JsonValueSchema });
export type AgentToolOutputDetail = z.infer<typeof AgentToolOutputDetailSchema>;

/** One alternative at a message-tree branch point, in creation order. */
export const AgentMessageSiblingSchema = z.strictObject({
  id: z.string().min(1),
  modelId: UniqueModelIdSchema.nullable(),
  status: z.enum(['pending', 'streaming', 'success', 'error', 'cancelled', 'interrupted']),
  siblingsGroupId: z.number().int().nonnegative(),
});
export type AgentMessageSibling = z.infer<typeof AgentMessageSiblingSchema>;

export const AgentMessageViewSchema = z
  .strictObject({
    id: z.string().min(1),
    sessionId: z.string().min(1),
    /** Previous message in the tree; absent on live projections that do not carry it. */
    parentId: z.string().min(1).nullable().optional(),
    /** 0 for an ordinary branch; >0 for answers of one multi-model question. */
    siblingsGroupId: z.number().int().nonnegative().optional(),
    /**
     * Every child of this message's parent, this one included, when there is more
     * than one. Transcript reads attach it so the client can offer branch switching.
     */
    siblings: z.array(AgentMessageSiblingSchema).min(2).optional(),
    turnId: z.string().min(1).nullable(),
    role: z.enum(['user', 'assistant', 'system']),
    status: z.enum(['pending', 'streaming', 'success', 'error', 'cancelled', 'interrupted']),
    parts: z.array(AgentMessagePartSchema),
    // Local reading aids; execution and replay consume only parts.
    translations: MessageTranslationsSchema.optional(),
    stats: MessageStatsSchema.nullable(),
    modelId: UniqueModelIdSchema.nullable(),
    inferenceSnapshot: AgentInferenceSnapshotViewSchema.nullable(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .superRefine((message, context) => {
    for (const index of invalidQuoteCarriers(message.parts, message.role))
      context.addIssue({
        code: 'custom',
        message: 'Quote must belong to the primary user text carrier.',
        path: ['parts', index],
      });
  });
export type AgentMessageView = z.infer<typeof AgentMessageViewSchema>;

export const AgentInputPartSchema = z.union([
  z
    .strictObject({
      type: z.literal('text'),
      text: z.string(),
      ...quoteFields,
      pluginReferences: z.array(PluginTextReferenceSchema).optional(),
      skillReferences: z.array(SkillTextReferenceSchema).optional(),
      selectionReferences: z.array(SelectionTextReferenceSchema).optional(),
      sshReferences: z.array(SshTextReferenceSchema).optional(),
    })
    .refine(hasQuotePair, { message: 'Quote and author must occur together.' })
    .refine(
      ({ text, pluginReferences, skillReferences, selectionReferences, sshReferences, quotes }) => {
        let end = 0;
        return [
          ...(pluginReferences ?? []),
          ...(skillReferences ?? []),
          ...(selectionReferences ?? []),
          ...(sshReferences ?? []),
          ...(quotes ?? []).flatMap((quote) => (quote.reference ? [quote.reference] : [])),
        ]
          .sort((left, right) => left.offset - right.offset)
          .every((reference) => {
            if (
              reference.offset < end ||
              text.slice(reference.offset, reference.offset + reference.label.length) !==
                reference.label
            )
              return false;
            end = reference.offset + reference.label.length;
            return true;
          });
      },
      { message: 'Inline references must match non-overlapping text ranges.' },
    ),
  z.strictObject({
    type: z.literal('file'),
    fileEntryId: z.string().min(1),
    mediaType: z.string(),
    filename: z.string().optional(),
  }),
]);
export type AgentInputPart = z.infer<typeof AgentInputPartSchema>;

export const AgentApprovalViewSchema = z.strictObject({
  id: z.string().min(1),
  sessionId: z.string().min(1),
  turnId: z.string().min(1),
  toolCallId: z.string(),
  toolRef: AgentToolRefSchema,
  displayName: z.string(),
  input: JsonValueSchema,
  status: z.enum(['pending', 'approved', 'denied', 'cancelled']),
});
export type AgentApprovalView = z.infer<typeof AgentApprovalViewSchema>;

/**
 * Projected on demand from the Session's current Agent configuration and the
 * Host's local Runtime binding. The client may branch on these flags, never on
 * Runtime identity. Cancellation is required by the Runtime contract and is
 * therefore not a capability flag.
 */
export const AgentCapabilitiesSchema = z.strictObject({
  reasoning: z.boolean(),
  tools: z.boolean(),
  approvals: z.boolean(),
  attachments: z.boolean(),
});
export type AgentCapabilities = z.infer<typeof AgentCapabilitiesSchema>;

export const AgentInputPartsSchema = z
  .array(AgentInputPartSchema)
  .min(1)
  .superRefine((parts, context) => {
    for (const index of invalidQuoteCarriers(parts))
      context.addIssue({
        code: 'custom',
        message: 'Quote must belong to the primary user text carrier.',
        path: [index],
      });
  });

export const AgentUserPartsSchema = z
  .array(AgentMessagePartSchema)
  .superRefine((parts, context) => {
    for (const index of invalidQuoteCarriers(parts))
      context.addIssue({
        code: 'custom',
        message: 'Quote must belong to the primary user text carrier.',
        path: [index],
      });
  });
