import type { JsonValue } from '@/shared/contracts/agent';
import type {
  SshCodingAgentConversation,
  SshCodingAgentConversationState,
  SshCodingAgentMessage,
  SshCodingAgentToolCall,
} from '@/shared/contracts/sshCodingAgent';
import type { CherryMessagePart } from '@/shared/data/types/message';

import type {
  Availability,
  ConversationAction,
  ConversationInteractionResponse,
  ConversationMessage,
  ConversationSnapshot,
  ResourceRead,
} from '../contracts';

function toJsonValue(value: unknown): JsonValue {
  if (
    value === null ||
    typeof value === 'string' ||
    typeof value === 'number' ||
    typeof value === 'boolean'
  ) {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map(toJsonValue);
  }
  if (typeof value === 'object') {
    const output: Record<string, JsonValue> = {};
    for (const [key, entry] of Object.entries(value)) {
      if (entry !== undefined) output[key] = toJsonValue(entry);
    }
    return output;
  }
  return String(value);
}

function inlineResource(value: unknown): ResourceRead | undefined {
  if (value === undefined) return undefined;
  return {
    kind: 'inline',
    value: { kind: 'json', value: toJsonValue(value), complete: true },
  };
}

function projectToolOutput(tool: SshCodingAgentToolCall): ResourceRead | undefined {
  if (tool.diff) {
    return inlineResource({
      kind: 'file-diff',
      path: tool.diff.path,
      diffKind: tool.diff.kind,
      ...(tool.diff.oldPath ? { oldPath: tool.diff.oldPath } : {}),
      unifiedDiff: tool.diff.unifiedDiff,
      additions: tool.diff.additions,
      deletions: tool.diff.deletions,
      ...(tool.output !== undefined ? { rawOutput: tool.output } : {}),
    });
  }
  if (tool.errorText && tool.state === 'failed') {
    return inlineResource({ status: 'error', message: tool.errorText });
  }
  return inlineResource(tool.output);
}

/** Projects normalized SSH coding-agent session state onto the shared ConversationSnapshot contract. */
export function createSshAgentConversationProjector(scope: string) {
  const cache = new WeakMap<SshCodingAgentMessage, ConversationMessage>();
  const keyOf = (value: string) => JSON.stringify([scope, value]);

  const projectMessage = (message: SshCodingAgentMessage): ConversationMessage => {
    const cached = cache.get(message);
    if (cached) return cached;

    const tools = message.tools.map((tool) => {
      const input = inlineResource(tool.input ?? (tool.diff ? { path: tool.diff.path } : {}))!;
      const output = projectToolOutput(tool);
      return {
        key: keyOf(tool.id),
        title: tool.title || tool.name,
        state: tool.state,
        input,
        ...(output !== undefined ? { output } : {}),
      };
    });

    const parts: CherryMessagePart[] = [];
    const partKeys: string[] = [];
    for (const part of message.parts) {
      if (part.type === 'text') {
        parts.push({ type: 'text', text: part.text, state: part.state });
        partKeys.push(keyOf(part.id));
        continue;
      }
      if (part.type === 'reasoning') {
        parts.push({ type: 'reasoning', text: part.text, state: part.state });
        partKeys.push(keyOf(part.id));
        continue;
      }
      const tool = message.tools.find((item) => item.id === part.toolId);
      if (!tool) continue;
      const base = {
        type: 'dynamic-tool' as const,
        toolName: tool.diff ? 'file_diff' : 'ssh_agent_tool',
        toolCallId: keyOf(tool.id),
        input: undefined,
      };
      parts.push(
        tool.state === 'failed'
          ? { ...base, state: 'output-error', errorText: tool.errorText ?? '' }
          : tool.state === 'completed'
            ? { ...base, state: 'output-available', output: undefined }
            : { ...base, state: 'input-available' },
      );
      partKeys.push(keyOf(part.id));
    }

    const result: ConversationMessage = {
      key: keyOf(message.id),
      state: message.status,
      completeness: message.status === 'streaming' ? 'partial' : 'complete',
      display: {
        id: keyOf(message.id),
        role: message.role,
        createdAt: message.createdAt,
        ...(message.modelName ? { modelName: message.modelName } : {}),
        status:
          message.status === 'streaming'
            ? 'pending'
            : message.status === 'cancelled'
              ? 'paused'
              : message.status,
        data: { parts, partKeys },
      },
      actions: {},
      tools,
    };

    cache.set(message, result);
    return result;
  };

  return (
    state: SshCodingAgentConversationState,
    conversation: SshCodingAgentConversation | undefined,
    title: string,
  ): ConversationSnapshot => {
    const liveMessages = state.messages.map(projectMessage);
    const availability: Availability =
      state.phase === 'current'
        ? { state: 'enabled' }
        : state.phase === 'retired'
          ? { state: 'disabled', reason: 'retired' }
          : { state: 'disabled', reason: 'synchronizing' };

    const wrapAction = <TInput>(
      execute: (input: TInput) => Promise<void>,
    ): ConversationAction<TInput, void> => ({
      availability,
      execute: async (input) => {
        try {
          await execute(input);
          return { state: 'applied', value: undefined };
        } catch {
          return {
            state: 'rejected',
            failure: { code: 'target-unavailable', retry: 'read-again' },
          };
        }
      },
    });

    const isRunning =
      state.lifecycleState === 'starting' ||
      state.lifecycleState === 'running' ||
      state.lifecycleState === 'awaiting-approval' ||
      state.lifecycleState === 'awaiting-input';

    return {
      title,
      agentId: state.engineId,
      isSubmitting: state.submitting,
      freshness:
        state.phase === 'retired'
          ? { state: 'retired' }
          : state.phase === 'loading'
            ? { state: 'loading' }
            : state.phase === 'error'
              ? { state: 'cached', reason: 'offline' }
              : { state: 'current' },
      liveMessages,
      executions:
        isRunning || state.lifecycleState === 'failed'
          ? [
              {
                id: `${state.sessionId}:${state.lastSeq}`,
                state:
                  state.lifecycleState === 'awaiting-approval'
                    ? 'awaiting-approval'
                    : state.lifecycleState === 'awaiting-input'
                      ? 'awaiting-input'
                      : state.lifecycleState === 'failed'
                        ? 'failed'
                        : 'running',
                ...(isRunning && conversation
                  ? { cancel: wrapAction(() => conversation.cancel()) }
                  : {}),
              },
            ]
          : [],
      interactions: conversation
        ? state.pendingInteractions.map((pending) =>
            pending.kind === 'approval'
              ? {
                  id: pending.id,
                  kind: 'decision' as const,
                  title: pending.title,
                  ...(pending.toolName ? { toolName: pending.toolName } : {}),
                  state: 'pending' as const,
                  input: inlineResource({
                    ...(pending.description ? { description: pending.description } : {}),
                    ...(pending.input !== undefined ? { input: pending.input } : {}),
                    ...(pending.diff
                      ? {
                          path: pending.diff.path,
                          unifiedDiff: pending.diff.unifiedDiff,
                          additions: pending.diff.additions,
                          deletions: pending.diff.deletions,
                        }
                      : {}),
                  })!,
                  respond: wrapAction<ConversationInteractionResponse>((reply) => {
                    if (reply.kind === 'approve') {
                      return conversation.respond(pending.id, { kind: 'approve' });
                    }
                    if (reply.kind === 'deny') {
                      return conversation.respond(pending.id, {
                        kind: 'deny',
                        reason: reply.reason,
                      });
                    }
                    return Promise.reject(new Error('Unsupported approval response'));
                  }),
                }
              : {
                  id: pending.id,
                  kind: 'question' as const,
                  title: pending.title,
                  state: 'pending' as const,
                  input: {
                    kind: 'inline' as const,
                    value: {
                      kind: 'question' as const,
                      questions: pending.questions.map((item) => ({
                        ...(item.header ? { header: item.header } : {}),
                        question: item.question,
                        multiple: Boolean(item.multiple),
                        options: item.options.map((opt) => ({
                          label: opt.label,
                          ...(opt.description ? { description: opt.description } : {}),
                        })),
                      })),
                    },
                  },
                  respond: wrapAction<ConversationInteractionResponse>((reply) => {
                    if (reply.kind === 'answer') {
                      return conversation.respond(pending.id, {
                        kind: 'answer',
                        answers: reply.answers,
                      });
                    }
                    return Promise.reject(new Error('Unsupported question response'));
                  }),
                },
          )
        : [],
    };
  };
}
