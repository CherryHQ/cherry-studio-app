import { ZodError, z } from 'zod';

import type {
  AutoModelExecutionDecision,
  AutoModelRoutingInput,
} from '@/backend/ai/agent/autoModel';
import {
  AgentInferenceSnapshotV1Schema,
  AgentMessagePartSchema,
  AgentUserPartsSchema,
  AgentMessageViewSchema,
  AgentTurnViewSchema,
  type AgentMessagePart,
  type AgentMessageView,
  type AgentTurnView,
} from '@/shared/contracts/agent';
import type { MessageRuntimeSpan, MessageRuntimeTiming } from '@/shared/data/types/message';

import {
  isImmutableRuntimePart,
  RuntimeCorruptLaneError,
  type RuntimeDurableTurn,
  type RuntimeOutputPart,
} from '../runtime';
import { toAgentErrorView, toAgentMessagePart } from './runtimeProjection';

/** Display identities accompany execution; terminal content and replay settle into Cherry. */
export const DurableTurnMetadataSchema = z.object({
  userParts: AgentUserPartsSchema,
  retainedParts: z.array(AgentMessagePartSchema).optional(),
  inferenceSnapshot: AgentInferenceSnapshotV1Schema,
  modelSource: z.enum(['turn', 'session', 'agent']).optional(),
  // Released turns predating workspace support remain unbound on recovery.
  workspaceFolderId: z.string().min(1).nullable().default(null),
  referencedFileEntryIds: z.array(z.string()),
  hasHistoryBeforeActiveTurn: z.boolean(),
  /** True when this turn executes inside a delegated subagent session. */
  delegated: z.boolean().optional(),
  /** One answer of a multi-model question or a read-only subagent: tools are limited to reads. */
  readOnlyTools: z.boolean().optional(),
  /** The question's parent in the message tree, so live rows can be placed on a branch. */
  parentMessageId: z.string().nullable().optional(),
  /** The question's original creation time, preserved when retrying or adding sibling answers. */
  userCreatedAt: z.string().optional(),
  autoRouting: z.custom<AutoModelRoutingInput>().optional(),
  autoDecision: z.custom<AutoModelExecutionDecision>().optional(),
});

// The metadata and part boundaries validate these two fields before assembly. safeExtend
// preserves the message-level checks, including the cross-part quote carrier refinement.
const DurableMessageViewSchema = AgentMessageViewSchema.safeExtend({
  parts: z.custom<AgentMessagePart[]>(),
  inferenceSnapshot: z.custom<AgentMessageView['inferenceSnapshot']>(),
});
const committedMessageParts = new WeakMap<RuntimeOutputPart, AgentMessagePart>();

function projectPart(part: RuntimeOutputPart): AgentMessagePart {
  if (!isImmutableRuntimePart(part)) return toAgentMessagePart(part);
  let projected = committedMessageParts.get(part);
  if (!projected) {
    projected = toAgentMessagePart(part);
    committedMessageParts.set(part, projected);
  }
  return projected;
}

/** The desktop-aligned message timing: wall clock, tool execution, and approval waits. */
export function durableRuntimeTiming(turn: RuntimeDurableTurn): MessageRuntimeTiming | undefined {
  const timing = turn.timing;
  if (!timing) return undefined;
  const spans: MessageRuntimeSpan[] = [
    ...timing.tools
      .filter((tool) => tool.toolCallId.trim().length > 0)
      .map((tool) => ({
        id: `tool:${tool.toolCallId}`,
        kind: 'tool-execution' as const,
        toolCallId: tool.toolCallId,
        toolName: tool.toolName,
        startedAt: tool.startedAt,
        completedAt: Math.max(tool.startedAt, tool.completedAt),
      })),
    ...(timing.approvals ?? [])
      .filter((approval) => approval.toolCallId.trim().length > 0)
      .map((approval) => ({
        id: `approval:${approval.approvalId}`,
        kind: 'approval-wait' as const,
        approvalId: approval.approvalId,
        toolCallId: approval.toolCallId,
        ...(approval.toolName ? { toolName: approval.toolName } : {}),
        startedAt: approval.startedAt,
        ...(approval.completedAt !== undefined
          ? { completedAt: Math.max(approval.startedAt, approval.completedAt) }
          : {}),
      })),
  ].sort((left, right) => left.startedAt - right.startedAt || left.id.localeCompare(right.id));
  return {
    startedAt: timing.startedAt,
    ...(timing.completedAt !== undefined ? { completedAt: timing.completedAt } : {}),
    spans,
  };
}

export function projectDurableHostTurn(turn: RuntimeDurableTurn): {
  turn: AgentTurnView;
  user: AgentMessageView;
  assistant: AgentMessageView | null;
} {
  try {
    const metadata = DurableTurnMetadataSchema.parse(turn.metadata);
    const terminal = turn.status !== 'running' && turn.status !== 'queued';
    // A failed provider attempt may still be retrying. Only a terminal failure belongs in the reply.
    const error =
      turn.error && (turn.status === 'failed' || turn.status === 'interrupted')
        ? toAgentErrorView(turn.error)
        : null;
    const resolvedModel = turn.resolvedAutoModel ?? metadata.inferenceSnapshot.model;
    const resolvedInferenceSnapshot = turn.resolvedAutoModel
      ? { ...metadata.inferenceSnapshot, model: turn.resolvedAutoModel }
      : metadata.inferenceSnapshot;
    const common = {
      sessionId: turn.identity.sessionId,
      turnId: turn.identity.turnId,
      createdAt: new Date(turn.createdAt).toISOString(),
      updatedAt: new Date(turn.updatedAt).toISOString(),
      modelId: resolvedModel.uniqueModelId,
      inferenceSnapshot: { status: 'supported' as const, snapshot: resolvedInferenceSnapshot },
      stats: null,
    };
    const user = DurableMessageViewSchema.parse({
      ...common,
      ...(metadata.userCreatedAt ? { createdAt: metadata.userCreatedAt } : {}),
      ...(metadata.parentMessageId !== undefined ? { parentId: metadata.parentMessageId } : {}),
      id: turn.userMessageId,
      role: 'user',
      status: 'success',
      parts: metadata.userParts,
    });
    const parts = [
      ...(metadata.retainedParts ?? []),
      ...turn.parts
        .filter((part) => !metadata.inferenceSnapshot.imageGeneration || part.type !== 'tool')
        .map(projectPart),
    ];
    if (error)
      parts.push({
        id: `durable-error:${turn.identity.requestId}`,
        type: 'data-error',
        data: error,
      });
    const assistant = turn.hasAssistant
      ? DurableMessageViewSchema.parse({
          ...common,
          id: turn.assistantMessageId,
          parentId: turn.userMessageId,
          stats: assistantStats(turn),
          role: 'assistant',
          status:
            turn.status === 'queued'
              ? 'pending'
              : turn.status === 'running'
                ? 'streaming'
                : turn.status === 'completed'
                  ? 'success'
                  : turn.status === 'failed'
                    ? 'error'
                    : turn.status,
          parts,
        })
      : null;
    const view = AgentTurnViewSchema.parse({
      id: turn.identity.turnId,
      sessionId: turn.identity.sessionId,
      status: turn.status === 'queued' ? 'running' : turn.status,
      assistantMessageId: turn.assistantMessageId,
      error,
      // Always present: clients skip turn updates whose fields are unchanged.
      isRetrying: turn.isRetrying === true,
      retryAt:
        turn.isRetrying === true &&
        typeof turn.retryAt === 'number' &&
        Number.isFinite(turn.retryAt)
          ? new Date(turn.retryAt).toISOString()
          : null,
      isPaused: turn.isPaused === true,
      switchingModelName: turn.switchingModelName ?? null,
      startedAt: common.createdAt,
      endedAt: terminal ? common.updatedAt : null,
    });
    return { turn: view, user, assistant };
  } catch (error) {
    if (error instanceof ZodError) {
      throw new RuntimeCorruptLaneError('Durable turn metadata failed schema validation.', {
        lane: { sessionId: turn.identity.sessionId, slot: turn.identity.slot },
        cause: error,
      });
    }
    throw error;
  }
}

function assistantStats(turn: RuntimeDurableTurn): AgentMessageView['stats'] {
  const runtimeTiming = durableRuntimeTiming(turn);
  if (!runtimeTiming && turn.contextTokens === undefined && !turn.usage) return null;
  return {
    ...(turn.usage
      ? {
          inputTokens: turn.usage.inputTokens,
          outputTokens: turn.usage.outputTokens,
          totalTokens: turn.usage.totalTokens,
        }
      : {}),
    ...(runtimeTiming ? { runtimeTiming } : {}),
    ...(turn.contextTokens !== undefined ? { contextTokens: turn.contextTokens } : {}),
  };
}
