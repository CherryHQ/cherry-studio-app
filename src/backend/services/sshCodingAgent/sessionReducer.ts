import type {
  SshCodingAgentEngineId,
  SshCodingAgentLifecycleState,
  SshCodingAgentMessage,
  SshCodingAgentMessagePart,
  SshCodingAgentPendingInteraction,
  SshCodingAgentPermissionMode,
  SshCodingAgentReasoningEffort,
  SshCodingAgentSlashCommand,
  SshCodingAgentToolCall,
  SshCodingAgentUsageSummary,
} from '@/shared/contracts/sshCodingAgent';

import { getEngineDescriptor } from './engineCatalog';
import type { NormalizedEnvelope, NormalizedSessionEvent } from './protocolAdapter';

export type SessionProjection = {
  sessionId: string;
  engineId: SshCodingAgentEngineId;
  workingDirectory: string;
  permissionMode: SshCodingAgentPermissionMode;
  reasoningEffort?: SshCodingAgentReasoningEffort;
  externalSessionId?: string;
  modelName?: string;
  state: SshCodingAgentLifecycleState;
  lastSeq: number;
  activeTurnId: string | null;
  messages: readonly SshCodingAgentMessage[];
  pendingInteractions: readonly SshCodingAgentPendingInteraction[];
  queuedPrompts: readonly string[];
  slashCommands: readonly SshCodingAgentSlashCommand[];
  lastError: { code?: string; message: string; exitCode?: number; recoverable?: boolean } | null;
};

/** Creates an empty initial projection hydrated with the engine's default slash catalog. */
export function createInitialSessionProjection(input: {
  sessionId: string;
  engineId: SshCodingAgentEngineId;
  workingDirectory: string;
  permissionMode: SshCodingAgentPermissionMode;
  reasoningEffort?: SshCodingAgentReasoningEffort;
  externalSessionId?: string;
}): SessionProjection {
  return {
    sessionId: input.sessionId,
    engineId: input.engineId,
    workingDirectory: input.workingDirectory,
    permissionMode: input.permissionMode,
    ...(input.reasoningEffort ? { reasoningEffort: input.reasoningEffort } : {}),
    ...(input.externalSessionId ? { externalSessionId: input.externalSessionId } : {}),
    state: 'idle',
    lastSeq: 0,
    activeTurnId: null,
    messages: [],
    pendingInteractions: [],
    queuedPrompts: [],
    slashCommands: getEngineDescriptor(input.engineId).capabilities.slashCommands,
    lastError: null,
  };
}

function ensureStreamingAssistantMessage(
  messages: readonly SshCodingAgentMessage[],
  turnId: string,
  timestamp: string,
  modelName?: string,
): { messages: SshCodingAgentMessage[]; index: number } {
  const copy = [...messages];
  const assistantId = `assistant:${turnId}`;
  const existingIndex = copy.findIndex((msg) => msg.id === assistantId);
  if (existingIndex >= 0) return { messages: copy, index: existingIndex };
  const last = copy[copy.length - 1];
  if (last && last.role === 'assistant' && last.status === 'streaming') {
    return { messages: copy, index: copy.length - 1 };
  }
  copy.push({
    id: assistantId,
    role: 'assistant',
    status: 'streaming',
    createdAt: timestamp,
    ...(modelName ? { modelName } : {}),
    parts: [],
    tools: [],
  });
  return { messages: copy, index: copy.length - 1 };
}

function appendStreamPart(
  parts: readonly SshCodingAgentMessagePart[],
  kind: 'text' | 'reasoning',
  delta: string,
  idSeed: string,
): readonly SshCodingAgentMessagePart[] {
  const last = parts[parts.length - 1];
  if (last && last.type === kind) {
    return [...parts.slice(0, -1), { ...last, text: last.text + delta, state: 'streaming' }];
  }
  return [...parts, { id: `${kind}:${idSeed}`, type: kind, text: delta, state: 'streaming' }];
}

function finalizeStreamingMessages(
  messages: readonly SshCodingAgentMessage[],
  status: 'success' | 'cancelled' | 'error',
  extras?: { modelName?: string; usage?: SshCodingAgentUsageSummary },
): readonly SshCodingAgentMessage[] {
  return messages.map((msg) =>
    msg.role === 'assistant' && msg.status === 'streaming'
      ? {
          ...msg,
          status,
          parts: msg.parts.map((part) =>
            part.type === 'tool' ? part : { ...part, state: 'done' },
          ),
          ...(extras?.modelName ? { modelName: extras.modelName } : {}),
          ...(extras?.usage ? { usage: extras.usage } : {}),
        }
      : msg,
  );
}

function upsertAssistantTool(
  base: SessionProjection,
  turnId: string,
  timestamp: string,
  toolId: string,
  mergeTool: (existing: SshCodingAgentToolCall | undefined) => SshCodingAgentToolCall,
  markRunning: boolean,
): SessionProjection {
  const { messages, index } = ensureStreamingAssistantMessage(
    base.messages,
    turnId,
    timestamp,
    base.modelName,
  );
  const target = messages[index];
  const existingIndex = target.tools.findIndex((tool) => tool.id === toolId);
  const updatedTool = mergeTool(existingIndex >= 0 ? target.tools[existingIndex] : undefined);
  const nextTools =
    existingIndex >= 0
      ? target.tools.map((tool, i) => (i === existingIndex ? updatedTool : tool))
      : [...target.tools, updatedTool];
  const hasToolPart = target.parts.some((part) => part.type === 'tool' && part.toolId === toolId);
  const nextParts = hasToolPart
    ? target.parts
    : [...target.parts, { id: `tool:${toolId}`, type: 'tool' as const, toolId }];
  messages[index] = { ...target, tools: nextTools, parts: nextParts };
  return {
    ...base,
    activeTurnId: turnId,
    ...(markRunning ? { state: deriveInteractionState(base.pendingInteractions, 'running') } : {}),
    messages,
  };
}

function deriveInteractionState(
  pending: readonly SshCodingAgentPendingInteraction[],
  fallback: SshCodingAgentLifecycleState,
): SshCodingAgentLifecycleState {
  const first = pending[0];
  if (!first) return fallback;
  return first.kind === 'approval' ? 'awaiting-approval' : 'awaiting-input';
}

/**
 * Pure monotonic state reducer for a coding-agent session.
 * Duplicate or stale envelopes (`seq <= projection.lastSeq`) are ignored so reconnect
 * replay is strictly idempotent.
 */
export function applyNormalizedEnvelope(
  projection: SessionProjection,
  envelope: NormalizedEnvelope,
): SessionProjection {
  if (envelope.seq <= projection.lastSeq) return projection;
  return applyNormalizedEvent(
    { ...projection, lastSeq: envelope.seq },
    envelope.event,
    envelope.timestamp,
    envelope.seq,
    `${envelope.seq}`,
  );
}

function applyNormalizedEvent(
  base: SessionProjection,
  event: NormalizedSessionEvent,
  timestamp: string,
  seq: number,
  idSeed: string,
): SessionProjection {
  switch (event.type) {
    case 'batch': {
      let current = base;
      for (let index = 0; index < event.events.length; index += 1) {
        current = applyNormalizedEvent(
          current,
          event.events[index],
          timestamp,
          seq,
          `${idSeed}:${index}`,
        );
      }
      return current;
    }

    case 'heartbeat':
      return base;

    case 'session.started':
      return {
        ...base,
        ...(event.externalSessionId ? { externalSessionId: event.externalSessionId } : {}),
        ...(event.modelName ? { modelName: event.modelName } : {}),
        ...(event.workingDirectory ? { workingDirectory: event.workingDirectory } : {}),
        state: base.state === 'starting' ? 'running' : base.state,
      };

    case 'session.state':
      return { ...base, state: event.state };

    case 'turn.started': {
      const nextMessages = [...base.messages];
      if (event.userPrompt) {
        const userId = `user:${event.turnId}`;
        if (!nextMessages.some((msg) => msg.id === userId)) {
          nextMessages.push({
            id: userId,
            role: 'user',
            status: 'success',
            createdAt: timestamp,
            parts: [{ id: `text:${userId}`, type: 'text', text: event.userPrompt, state: 'done' }],
            tools: [],
          });
        }
      }
      return {
        ...base,
        activeTurnId: event.turnId,
        state: deriveInteractionState(base.pendingInteractions, 'running'),
        lastError: null,
        messages: nextMessages,
      };
    }

    case 'text.delta':
    case 'reasoning.delta': {
      const turnId = event.turnId ?? base.activeTurnId ?? `turn-${seq}`;
      const { messages, index } = ensureStreamingAssistantMessage(
        base.messages,
        turnId,
        timestamp,
        base.modelName,
      );
      const target = messages[index];
      const partKind = event.type === 'text.delta' ? 'text' : 'reasoning';
      messages[index] = {
        ...target,
        parts: appendStreamPart(target.parts, partKind, event.delta, idSeed),
      };
      return {
        ...base,
        activeTurnId: turnId,
        state: deriveInteractionState(base.pendingInteractions, 'running'),
        messages,
      };
    }

    case 'tool.start':
      return upsertAssistantTool(
        base,
        event.turnId ?? base.activeTurnId ?? `turn-${seq}`,
        timestamp,
        event.tool.id,
        (existing) => (existing ? { ...existing, ...event.tool } : event.tool),
        true,
      );

    case 'tool.update':
    case 'tool.result':
      return upsertAssistantTool(
        base,
        event.turnId ?? base.activeTurnId ?? `turn-${seq}`,
        timestamp,
        event.toolId,
        (existing) => ({
          ...(existing ?? { id: event.toolId, name: 'tool', state: event.state ?? 'completed' }),
          ...(event.state ? { state: event.state } : {}),
          ...('title' in event && event.title ? { title: event.title } : {}),
          ...('input' in event && event.input !== undefined ? { input: event.input } : {}),
          ...(event.output !== undefined ? { output: event.output } : {}),
          ...(event.diff ? { diff: event.diff } : {}),
          ...(event.errorText !== undefined ? { errorText: event.errorText } : {}),
        }),
        false,
      );

    case 'file.diff': {
      const toolId = event.toolId ?? `diff:${idSeed}:${event.diff.path}`;
      return upsertAssistantTool(
        base,
        event.turnId ?? base.activeTurnId ?? `turn-${seq}`,
        timestamp,
        toolId,
        (existing) =>
          existing
            ? { ...existing, diff: event.diff, state: 'completed' }
            : {
                id: toolId,
                name: 'file_diff',
                title: event.diff.path,
                state: 'completed',
                diff: event.diff,
              },
        false,
      );
    }

    case 'interaction.request': {
      if (
        !getEngineDescriptor(base.engineId).capabilities.approvals ||
        event.interaction.kind !== 'approval'
      ) {
        return base;
      }
      const exists = base.pendingInteractions.some((item) => item.id === event.interaction.id);
      const nextPending = exists
        ? base.pendingInteractions.map((item) =>
            item.id === event.interaction.id ? event.interaction : item,
          )
        : [...base.pendingInteractions, event.interaction];
      return {
        ...base,
        pendingInteractions: nextPending,
        state: deriveInteractionState(nextPending, base.state),
      };
    }

    case 'interaction.resolved': {
      const nextPending = base.pendingInteractions.filter(
        (item) => item.id !== event.interactionId,
      );
      const fallback: SshCodingAgentLifecycleState = base.activeTurnId
        ? 'running'
        : base.state === 'awaiting-approval' || base.state === 'awaiting-input'
          ? 'idle'
          : base.state;
      return {
        ...base,
        pendingInteractions: nextPending,
        state: deriveInteractionState(nextPending, fallback),
      };
    }

    case 'slash.catalog':
      return { ...base, slashCommands: event.commands };

    case 'turn.completed':
      return {
        ...base,
        activeTurnId: null,
        ...(event.modelName ? { modelName: event.modelName } : {}),
        state: base.lastError ? 'failed' : 'idle',
        pendingInteractions: [],
        messages: finalizeStreamingMessages(base.messages, 'success', {
          modelName: event.modelName,
          usage: event.usage,
        }),
      };

    case 'turn.cancelled':
      return {
        ...base,
        lastError: null,
        activeTurnId: null,
        pendingInteractions: [],
        state: 'idle',
        messages: finalizeStreamingMessages(base.messages, 'cancelled'),
      };

    case 'error':
      return {
        ...base,
        activeTurnId: null,
        pendingInteractions: [],
        state: 'failed',
        lastError: {
          ...(event.code ? { code: event.code } : {}),
          message: base.lastError?.message ?? event.message,
          exitCode: event.exitCode,
          ...(event.recoverable !== undefined ? { recoverable: event.recoverable } : {}),
        },
        messages: finalizeStreamingMessages(base.messages, 'error'),
      };
  }
}
