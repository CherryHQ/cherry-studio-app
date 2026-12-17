import type {
  SshCodingAgentEngineId,
  SshCodingAgentFileDiff,
  SshCodingAgentInteractionResponse,
  SshCodingAgentLifecycleState,
  SshCodingAgentMessage,
  SshCodingAgentMessagePart,
  SshCodingAgentPendingInteraction,
  SshCodingAgentPermissionMode,
  SshCodingAgentQuestionItem,
  SshCodingAgentReasoningEffort,
  SshCodingAgentSendMode,
  SshCodingAgentSlashCommand,
  SshCodingAgentToolCall,
  SshCodingAgentToolState,
  SshCodingAgentUsageSummary,
} from '@/shared/contracts/sshCodingAgent';

import { getEngineDescriptor } from './engineCatalog';

export type NormalizedSessionEvent =
  | {
      type: 'session.started';
      sessionId: string;
      engineId: SshCodingAgentEngineId;
      externalSessionId?: string;
      modelName?: string;
      workingDirectory?: string;
    }
  | {
      type: 'session.state';
      state: SshCodingAgentLifecycleState;
      detail?: string;
    }
  | {
      type: 'turn.started';
      turnId: string;
      userPrompt?: string;
    }
  | {
      type: 'text.delta';
      turnId?: string;
      delta: string;
    }
  | {
      type: 'reasoning.delta';
      turnId?: string;
      delta: string;
    }
  | {
      type: 'tool.start';
      turnId?: string;
      tool: SshCodingAgentToolCall;
    }
  | {
      type: 'tool.update';
      turnId?: string;
      toolId: string;
      state?: SshCodingAgentToolState;
      title?: string;
      input?: unknown;
      output?: unknown;
      diff?: SshCodingAgentFileDiff;
      errorText?: string;
    }
  | {
      type: 'tool.result';
      turnId?: string;
      toolId: string;
      state: 'completed' | 'failed';
      output?: unknown;
      diff?: SshCodingAgentFileDiff;
      errorText?: string;
    }
  | {
      type: 'file.diff';
      turnId?: string;
      toolId?: string;
      diff: SshCodingAgentFileDiff;
    }
  | {
      type: 'interaction.request';
      interaction: SshCodingAgentPendingInteraction;
    }
  | {
      type: 'interaction.resolved';
      interactionId: string;
      outcome: 'approved' | 'denied' | 'answered' | 'expired';
    }
  | {
      type: 'slash.catalog';
      commands: readonly SshCodingAgentSlashCommand[];
    }
  | {
      type: 'queue.updated';
      queuedPrompts: readonly string[];
    }
  | {
      type: 'turn.completed';
      turnId?: string;
      modelName?: string;
      usage?: SshCodingAgentUsageSummary;
    }
  | {
      type: 'turn.cancelled';
      turnId?: string;
      reason?: string;
    }
  | {
      type: 'error';
      code?: string;
      message: string;
      recoverable?: boolean;
    }
  | {
      type: 'heartbeat';
    }
  | {
      type: 'batch';
      events: readonly NormalizedSessionEvent[];
    };

export type NormalizedEnvelope = {
  seq: number;
  timestamp: string;
  event: NormalizedSessionEvent;
};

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
  lastError: { code?: string; message: string; recoverable?: boolean } | null;
};

export type ClientControlPayload =
  | {
      kind: 'prompt';
      requestId: string;
      text: string;
      mode: SshCodingAgentSendMode;
      permissionMode: SshCodingAgentPermissionMode;
      reasoningEffort?: SshCodingAgentReasoningEffort;
    }
  | {
      kind: 'cancel';
      requestId: string;
      reason?: string;
    }
  | {
      kind: 'set_permission_mode';
      requestId: string;
      permissionMode: SshCodingAgentPermissionMode;
    }
  | {
      kind: 'set_reasoning_effort';
      requestId: string;
      reasoningEffort: SshCodingAgentReasoningEffort;
    }
  | {
      kind: 'interaction_response';
      requestId: string;
      interactionId: string;
      response: SshCodingAgentInteractionResponse;
    }
  | {
      kind: 'slash_command';
      requestId: string;
      command: string;
      args?: string;
    };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readString(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

function readNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

/** Computes added and deleted line counts from a unified diff body. */
export function computeUnifiedDiffStats(unifiedDiff: string): {
  additions: number;
  deletions: number;
} {
  let additions = 0;
  let deletions = 0;
  for (const line of unifiedDiff.split('\n')) {
    if (line.startsWith('+++') || line.startsWith('---') || line.startsWith('@@')) continue;
    if (line.startsWith('+')) additions++;
    else if (line.startsWith('-')) deletions++;
  }
  return { additions, deletions };
}

/** Builds a normalized diff object from structured fields or raw unified diff text. */
export function normalizeFileDiff(input: {
  path: string;
  unifiedDiff: string;
  kind?: SshCodingAgentFileDiff['kind'];
  oldPath?: string;
}): SshCodingAgentFileDiff {
  const stats = computeUnifiedDiffStats(input.unifiedDiff);
  return {
    path: input.path,
    kind: input.kind ?? 'modify',
    ...(input.oldPath ? { oldPath: input.oldPath } : {}),
    unifiedDiff: input.unifiedDiff,
    additions: stats.additions,
    deletions: stats.deletions,
  };
}

/** Synthesizes a minimal unified diff from old/new text when an agent omits a patch header. */
export function synthesizeUnifiedDiff(path: string, oldText: string, newText: string): string {
  const oldLines = oldText ? oldText.split('\n') : [];
  const newLines = newText ? newText.split('\n') : [];
  const header = [
    `--- a/${path}`,
    `+++ b/${path}`,
    `@@ -1,${oldLines.length} +1,${newLines.length} @@`,
  ];
  const removed = oldLines.map((line) => `-${line}`);
  const added = newLines.map((line) => `+${line}`);
  return [...header, ...removed, ...added].join('\n');
}

/** Extracts a `SshCodingAgentFileDiff` from common tool/ACP/Codex/Claude/OpenCode diff payloads. */
export function extractFileDiffFromPayload(payload: unknown): SshCodingAgentFileDiff | undefined {
  if (!isRecord(payload)) return undefined;
  const path =
    readString(payload.path) ??
    readString(payload.file_path) ??
    readString(payload.filePath) ??
    readString(payload.filename);
  const rawDiff =
    readString(payload.unifiedDiff) ?? readString(payload.diff) ?? readString(payload.patch);
  if (path && rawDiff) {
    const rawKind = readString(payload.kind) ?? readString(payload.changeType);
    const kind: SshCodingAgentFileDiff['kind'] =
      rawKind === 'create' || rawKind === 'add'
        ? 'create'
        : rawKind === 'delete' || rawKind === 'remove'
          ? 'delete'
          : rawKind === 'rename'
            ? 'rename'
            : 'modify';
    return normalizeFileDiff({
      path,
      kind,
      oldPath: readString(payload.oldPath) ?? readString(payload.old_path),
      unifiedDiff: rawDiff,
    });
  }
  const oldText =
    readString(payload.oldText) ?? readString(payload.old_string) ?? readString(payload.oldContent);
  const newText =
    readString(payload.newText) ??
    readString(payload.new_string) ??
    readString(payload.newContent) ??
    readString(payload.content);
  if (path && (oldText !== undefined || newText !== undefined)) {
    const unifiedDiff = synthesizeUnifiedDiff(path, oldText ?? '', newText ?? '');
    return normalizeFileDiff({
      path,
      kind: oldText === undefined ? 'create' : newText === undefined ? 'delete' : 'modify',
      unifiedDiff,
    });
  }
  return undefined;
}

function normalizeUsage(raw: unknown): SshCodingAgentUsageSummary | undefined {
  if (!isRecord(raw)) return undefined;
  const inputTokens = readNumber(raw.input_tokens) ?? readNumber(raw.inputTokens);
  const outputTokens = readNumber(raw.output_tokens) ?? readNumber(raw.outputTokens);
  const totalTokens =
    readNumber(raw.total_tokens) ??
    readNumber(raw.totalTokens) ??
    (inputTokens !== undefined && outputTokens !== undefined
      ? inputTokens + outputTokens
      : undefined);
  const costUsd =
    readNumber(raw.cost_usd) ?? readNumber(raw.total_cost_usd) ?? readNumber(raw.costUsd);
  if (
    inputTokens === undefined &&
    outputTokens === undefined &&
    totalTokens === undefined &&
    costUsd === undefined
  ) {
    return undefined;
  }
  return {
    ...(inputTokens !== undefined ? { inputTokens } : {}),
    ...(outputTokens !== undefined ? { outputTokens } : {}),
    ...(totalTokens !== undefined ? { totalTokens } : {}),
    ...(costUsd !== undefined ? { costUsd } : {}),
  };
}

function normalizeToolState(
  raw: unknown,
  fallback: SshCodingAgentToolState,
): SshCodingAgentToolState {
  switch (raw) {
    case 'streaming':
    case 'pending':
      return 'streaming';
    case 'input-ready':
    case 'in_progress':
    case 'running':
      return 'input-ready';
    case 'completed':
    case 'done':
    case 'success':
      return 'completed';
    case 'failed':
    case 'error':
      return 'failed';
    default:
      return fallback;
  }
}

function normalizeQuestionItems(raw: unknown): SshCodingAgentQuestionItem[] {
  if (!Array.isArray(raw)) return [];
  const items: SshCodingAgentQuestionItem[] = [];
  for (let index = 0; index < raw.length; index++) {
    const entry = raw[index];
    if (!isRecord(entry)) continue;
    const question =
      readString(entry.question) ?? readString(entry.prompt) ?? readString(entry.text);
    if (!question) continue;
    const rawOptions = Array.isArray(entry.options) ? entry.options : [];
    const options = rawOptions
      .map((option, optIdx) => {
        if (typeof option === 'string') {
          return { id: option, label: option };
        }
        if (isRecord(option)) {
          const label =
            readString(option.label) ?? readString(option.title) ?? readString(option.id);
          if (!label) return null;
          return {
            id: readString(option.id) ?? label ?? `opt-${optIdx}`,
            label,
            ...(readString(option.description)
              ? { description: readString(option.description) }
              : {}),
          };
        }
        return null;
      })
      .filter((option): option is NonNullable<typeof option> => option !== null);
    items.push({
      id: readString(entry.id) ?? question ?? `q-${index}`,
      ...(readString(entry.header) ? { header: readString(entry.header) } : {}),
      question,
      ...(typeof entry.multiple === 'boolean' ? { multiple: entry.multiple } : {}),
      options,
    });
  }
  return items;
}

function normalizeAcpJsonRpc(
  parsed: Record<string, unknown>,
  seq: number,
  timestamp: string,
): NormalizedEnvelope | null {
  const method = readString(parsed.method);
  const params = isRecord(parsed.params) ? parsed.params : undefined;
  if (!method || !params) return null;

  if (method === 'session/update') {
    const update = isRecord(params.update) ? params.update : params;
    const updateKind = readString(update.sessionUpdate) ?? readString(update.type);
    if (updateKind === 'agent_message_chunk') {
      const content = isRecord(update.content) ? update.content : update;
      const text = readString(content.text);
      if (text) return { seq, timestamp, event: { type: 'text.delta', delta: text } };
    }
    if (updateKind === 'agent_thought_chunk') {
      const content = isRecord(update.content) ? update.content : update;
      const text = readString(content.text);
      if (text) return { seq, timestamp, event: { type: 'reasoning.delta', delta: text } };
    }
    if (updateKind === 'tool_call') {
      const id = readString(update.toolCallId) ?? `acp-tool-${seq}`;
      const name = readString(update.title) ?? readString(update.kind) ?? 'tool';
      const diff = extractFileDiffFromPayload(update);
      return {
        seq,
        timestamp,
        event: {
          type: 'tool.start',
          tool: {
            id,
            name,
            title: readString(update.title),
            state: normalizeToolState(update.status, 'input-ready'),
            ...(update.rawInput !== undefined ? { input: update.rawInput } : {}),
            ...(diff ? { diff } : {}),
          },
        },
      };
    }
    if (updateKind === 'tool_call_update') {
      const toolId = readString(update.toolCallId) ?? `acp-tool-${seq}`;
      const status = normalizeToolState(update.status, 'input-ready');
      const contentItems = Array.isArray(update.content) ? update.content : [];
      let diff = extractFileDiffFromPayload(update);
      if (!diff) {
        for (const item of contentItems) {
          if (isRecord(item) && item.type === 'diff') {
            diff = extractFileDiffFromPayload(item);
            if (diff) break;
          }
        }
      }
      if (status === 'completed' || status === 'failed') {
        return {
          seq,
          timestamp,
          event: {
            type: 'tool.result',
            toolId,
            state: status,
            ...(update.rawOutput !== undefined ? { output: update.rawOutput } : {}),
            ...(diff ? { diff } : {}),
            ...(readString(update.error) ? { errorText: readString(update.error) } : {}),
          },
        };
      }
      return {
        seq,
        timestamp,
        event: {
          type: 'tool.update',
          toolId,
          state: status,
          ...(readString(update.title) ? { title: readString(update.title) } : {}),
          ...(update.rawInput !== undefined ? { input: update.rawInput } : {}),
          ...(update.rawOutput !== undefined ? { output: update.rawOutput } : {}),
          ...(diff ? { diff } : {}),
        },
      };
    }
    if (updateKind === 'available_commands_update' && Array.isArray(update.availableCommands)) {
      const commands: SshCodingAgentSlashCommand[] = [];
      for (const item of update.availableCommands) {
        if (!isRecord(item)) continue;
        const rawName = readString(item.name);
        if (!rawName) continue;
        const name = rawName.startsWith('/') ? rawName : `/${rawName}`;
        commands.push({
          name,
          description: readString(item.description) ?? '',
          ...(isRecord(item.input) && readString(item.input.hint)
            ? { argumentHint: readString(item.input.hint) }
            : {}),
          supportsInSession: true,
        });
      }
      return { seq, timestamp, event: { type: 'slash.catalog', commands } };
    }
  }

  if (method === 'session/request_permission') {
    const id =
      readString(parsed.id) ??
      (typeof parsed.id === 'number' ? String(parsed.id) : undefined) ??
      readString(params.requestId) ??
      `acp-perm-${seq}`;
    const toolCall = isRecord(params.toolCall) ? params.toolCall : undefined;
    const title =
      readString(toolCall?.title) ??
      readString(params.title) ??
      readString(toolCall?.kind) ??
      'Permission required';
    const diff = extractFileDiffFromPayload(toolCall ?? params);
    return {
      seq,
      timestamp,
      event: {
        type: 'interaction.request',
        interaction: {
          id,
          kind: 'approval',
          title,
          ...(readString(toolCall?.kind) ? { toolName: readString(toolCall?.kind) } : {}),
          ...(toolCall?.rawInput !== undefined ? { input: toolCall.rawInput } : {}),
          ...(diff ? { diff } : {}),
          createdAt: timestamp,
        },
      },
    };
  }

  return null;
}

function normalizeClaudeStreamEvent(
  parsed: Record<string, unknown>,
  seq: number,
  timestamp: string,
): NormalizedEnvelope | null {
  const type = readString(parsed.type);
  if (type === 'system' && readString(parsed.subtype) === 'init') {
    return {
      seq,
      timestamp,
      event: {
        type: 'session.started',
        sessionId: readString(parsed.session_id) ?? `claude-${seq}`,
        engineId: 'claude-code',
        externalSessionId: readString(parsed.session_id),
        modelName: readString(parsed.model),
        workingDirectory: readString(parsed.cwd),
      },
    };
  }
  if (type === 'content_block_delta' && isRecord(parsed.delta)) {
    const deltaType = readString(parsed.delta.type);
    if (deltaType === 'text_delta' && typeof parsed.delta.text === 'string') {
      return { seq, timestamp, event: { type: 'text.delta', delta: parsed.delta.text } };
    }
    if (deltaType === 'thinking_delta' && typeof parsed.delta.thinking === 'string') {
      return {
        seq,
        timestamp,
        event: { type: 'reasoning.delta', delta: parsed.delta.thinking },
      };
    }
  }
  if (type === 'assistant' && isRecord(parsed.message) && Array.isArray(parsed.message.content)) {
    const blocks = parsed.message.content;
    const events: NormalizedSessionEvent[] = [];
    for (let index = 0; index < blocks.length; index += 1) {
      const block = blocks[index];
      if (!isRecord(block)) continue;
      if (block.type === 'text' && typeof block.text === 'string' && block.text.length > 0) {
        events.push({ type: 'text.delta', delta: block.text });
      } else if (
        block.type === 'thinking' &&
        typeof block.thinking === 'string' &&
        block.thinking.length > 0
      ) {
        events.push({ type: 'reasoning.delta', delta: block.thinking });
      } else if (block.type === 'tool_use') {
        const id = readString(block.id) ?? `tool-${seq}-${index}`;
        const name = readString(block.name) ?? 'tool';
        const diff = extractFileDiffFromPayload(block.input);
        events.push({
          type: 'tool.start',
          tool: {
            id,
            name,
            state: 'input-ready',
            ...(block.input !== undefined ? { input: block.input } : {}),
            ...(diff ? { diff } : {}),
          },
        });
      }
    }
    if (events.length === 1) {
      return { seq, timestamp, event: events[0] };
    }
    if (events.length > 1) {
      return { seq, timestamp, event: { type: 'batch', events } };
    }
  }
  if (type === 'tool_result' || (type === 'user' && isRecord(parsed.message))) {
    const resultBlock =
      type === 'tool_result'
        ? parsed
        : Array.isArray(parsed.message.content)
          ? parsed.message.content.find((entry) => isRecord(entry) && entry.type === 'tool_result')
          : undefined;
    if (isRecord(resultBlock)) {
      const toolId =
        readString(resultBlock.tool_use_id) ?? readString(resultBlock.id) ?? `tool-${seq}`;
      const isError = resultBlock.is_error === true;
      const diff = extractFileDiffFromPayload(resultBlock);
      return {
        seq,
        timestamp,
        event: {
          type: 'tool.result',
          toolId,
          state: isError ? 'failed' : 'completed',
          output: resultBlock.content,
          ...(diff ? { diff } : {}),
          ...(isError && typeof resultBlock.content === 'string'
            ? { errorText: resultBlock.content }
            : {}),
        },
      };
    }
  }
  if (type === 'control_request') {
    const request = isRecord(parsed.request) ? parsed.request : parsed;
    const id = readString(parsed.request_id) ?? readString(request.id) ?? `perm-${seq}`;
    const toolName = readString(request.tool_name) ?? readString(request.toolName);
    const questions = normalizeQuestionItems(request.questions);
    if (questions.length > 0) {
      return {
        seq,
        timestamp,
        event: {
          type: 'interaction.request',
          interaction: {
            id,
            kind: 'question',
            title: readString(request.title) ?? questions[0].question,
            questions,
            createdAt: timestamp,
          },
        },
      };
    }
    const diff = extractFileDiffFromPayload(request.input ?? request);
    return {
      seq,
      timestamp,
      event: {
        type: 'interaction.request',
        interaction: {
          id,
          kind: 'approval',
          title: readString(request.title) ?? toolName ?? 'Approval required',
          ...(toolName ? { toolName } : {}),
          ...(readString(request.description)
            ? { description: readString(request.description) }
            : {}),
          ...(request.input !== undefined ? { input: request.input } : {}),
          ...(diff ? { diff } : {}),
          createdAt: timestamp,
        },
      },
    };
  }
  if (type === 'result') {
    const isError = parsed.is_error === true || parsed.subtype === 'error_during_execution';
    if (isError) {
      return {
        seq,
        timestamp,
        event: {
          type: 'error',
          code: readString(parsed.subtype),
          message: readString(parsed.result) ?? 'Remote agent execution failed',
          recoverable: true,
        },
      };
    }
    return {
      seq,
      timestamp,
      event: {
        type: 'turn.completed',
        modelName: readString(parsed.model),
        usage: normalizeUsage(parsed.usage ?? parsed),
      },
    };
  }
  return null;
}

function normalizeCodexStreamEvent(
  parsed: Record<string, unknown>,
  seq: number,
  timestamp: string,
): NormalizedEnvelope | null {
  const type = readString(parsed.type);
  if (type === 'thread.started') {
    const threadId = readString(parsed.thread_id);
    return {
      seq,
      timestamp,
      event: {
        type: 'session.started',
        sessionId: threadId ?? `codex-${seq}`,
        engineId: 'codex',
        externalSessionId: threadId,
      },
    };
  }
  if (type === 'turn.started') {
    return {
      seq,
      timestamp,
      event: { type: 'turn.started', turnId: readString(parsed.turn_id) ?? `turn-${seq}` },
    };
  }
  if (
    (type === 'item.started' || type === 'item.updated' || type === 'item.completed') &&
    isRecord(parsed.item)
  ) {
    const item = parsed.item;
    const itemType = readString(item.type);
    const itemId = readString(item.id) ?? `codex-item-${seq}`;
    if (itemType === 'agent_message') {
      const text = readString(item.text);
      if (text) return { seq, timestamp, event: { type: 'text.delta', delta: text } };
    }
    if (itemType === 'reasoning') {
      const text = readString(item.text);
      if (text) return { seq, timestamp, event: { type: 'reasoning.delta', delta: text } };
    }
    if (itemType === 'command_execution') {
      const command = readString(item.command);
      if (type === 'item.started') {
        return {
          seq,
          timestamp,
          event: {
            type: 'tool.start',
            tool: {
              id: itemId,
              name: 'bash',
              title: command,
              state: 'input-ready',
              input: { command },
            },
          },
        };
      }
      if (type === 'item.completed') {
        const exitCode = readNumber(item.exit_code);
        const failed = exitCode !== undefined && exitCode !== 0;
        return {
          seq,
          timestamp,
          event: {
            type: 'tool.result',
            toolId: itemId,
            state: failed ? 'failed' : 'completed',
            output: {
              command,
              exitCode,
              stdout: readString(item.aggregated_output) ?? '',
            },
          },
        };
      }
    }
    if (itemType === 'file_change') {
      const changes = Array.isArray(item.changes) ? item.changes : [item];
      const firstChange = changes.find((entry) => isRecord(entry));
      const diff = extractFileDiffFromPayload(firstChange ?? item);
      if (type === 'item.completed' && diff) {
        return {
          seq,
          timestamp,
          event: {
            type: 'file.diff',
            toolId: itemId,
            diff,
          },
        };
      }
      if (type === 'item.started') {
        return {
          seq,
          timestamp,
          event: {
            type: 'tool.start',
            tool: {
              id: itemId,
              name: 'edit_file',
              title: readString(firstChange?.path),
              state: 'input-ready',
              ...(diff ? { diff } : {}),
            },
          },
        };
      }
    }
  }
  if (type === 'turn.completed') {
    return {
      seq,
      timestamp,
      event: {
        type: 'turn.completed',
        usage: normalizeUsage(parsed.usage),
      },
    };
  }
  if (type === 'turn.failed') {
    const error = isRecord(parsed.error) ? parsed.error : parsed;
    return {
      seq,
      timestamp,
      event: {
        type: 'error',
        message: readString(error.message) ?? 'Codex turn failed',
        recoverable: true,
      },
    };
  }
  return null;
}

function normalizeGenericCliEvent(
  engineId: SshCodingAgentEngineId,
  parsed: Record<string, unknown>,
  seq: number,
  timestamp: string,
): NormalizedEnvelope | null {
  const type = readString(parsed.type);
  if (type === 'init') {
    const extId = readString(parsed.session_id) ?? readString(parsed.sessionId);
    return {
      seq,
      timestamp,
      event: {
        type: 'session.started',
        sessionId: extId ?? `${engineId}-${seq}`,
        engineId,
        externalSessionId: extId,
        modelName: readString(parsed.model),
      },
    };
  }
  if (type === 'message' || type === 'text') {
    const role = readString(parsed.role);
    if (role === 'user') return null;
    const text = readString(parsed.content) ?? readString(parsed.text) ?? readString(parsed.delta);
    if (text) return { seq, timestamp, event: { type: 'text.delta', delta: text } };
  }
  if (type === 'thought' || type === 'reasoning') {
    const text = readString(parsed.content) ?? readString(parsed.text) ?? readString(parsed.delta);
    if (text) return { seq, timestamp, event: { type: 'reasoning.delta', delta: text } };
  }
  if (type === 'tool_use') {
    const id = readString(parsed.tool_id) ?? readString(parsed.id) ?? `tool-${seq}`;
    const name = readString(parsed.tool_name) ?? readString(parsed.name) ?? 'tool';
    const input = parsed.parameters ?? parsed.input;
    const diff = extractFileDiffFromPayload(input ?? parsed);
    return {
      seq,
      timestamp,
      event: {
        type: 'tool.start',
        tool: {
          id,
          name,
          state: 'input-ready',
          ...(input !== undefined ? { input } : {}),
          ...(diff ? { diff } : {}),
        },
      },
    };
  }
  if (type === 'tool_result') {
    const toolId = readString(parsed.tool_id) ?? readString(parsed.id) ?? `tool-${seq}`;
    const failed = parsed.status === 'error' || parsed.is_error === true;
    const diff = extractFileDiffFromPayload(parsed.output ?? parsed);
    return {
      seq,
      timestamp,
      event: {
        type: 'tool.result',
        toolId,
        state: failed ? 'failed' : 'completed',
        output: parsed.output ?? parsed.content,
        ...(diff ? { diff } : {}),
        ...(failed && readString(parsed.error) ? { errorText: readString(parsed.error) } : {}),
      },
    };
  }
  if (type === 'patch' || type === 'file_diff') {
    const diff = extractFileDiffFromPayload(parsed);
    if (diff) return { seq, timestamp, event: { type: 'file.diff', diff } };
  }
  if (type === 'permission') {
    const id = readString(parsed.id) ?? `perm-${seq}`;
    const diff = extractFileDiffFromPayload(parsed);
    return {
      seq,
      timestamp,
      event: {
        type: 'interaction.request',
        interaction: {
          id,
          kind: 'approval',
          title: readString(parsed.title) ?? readString(parsed.tool) ?? 'Approval required',
          toolName: readString(parsed.tool),
          input: parsed.input,
          ...(diff ? { diff } : {}),
          createdAt: timestamp,
        },
      },
    };
  }
  if (type === 'result' || type === 'step_finish') {
    return {
      seq,
      timestamp,
      event: {
        type: 'turn.completed',
        modelName: readString(parsed.model),
        usage: normalizeUsage(parsed.stats ?? parsed.usage),
      },
    };
  }
  if (type === 'error') {
    return {
      seq,
      timestamp,
      event: {
        type: 'error',
        code: readString(parsed.code),
        message: readString(parsed.message) ?? 'Remote agent error',
        recoverable: true,
      },
    };
  }
  return null;
}

/**
 * Normalizes one line from the remote bridge `events.ndjson` log or raw engine JSON/text output
 * into a unified `NormalizedEnvelope`.
 */
export function normalizeEngineLine(
  engineId: SshCodingAgentEngineId,
  rawLine: string,
  fallbackSeq: number,
  fallbackTimestamp = new Date().toISOString(),
): NormalizedEnvelope | null {
  const trimmed = rawLine.trim();
  if (!trimmed) return null;

  if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (!isRecord(parsed)) return null;

      if (isRecord(parsed.event) && typeof parsed.event.type === 'string') {
        const seq =
          typeof parsed.seq === 'number' && Number.isSafeInteger(parsed.seq) && parsed.seq > 0
            ? parsed.seq
            : fallbackSeq;
        const timestamp = readString(parsed.timestamp) ?? fallbackTimestamp;
        return {
          seq,
          timestamp,
          event: parsed.event as NormalizedSessionEvent,
        };
      }

      if (parsed.jsonrpc === '2.0' || typeof parsed.method === 'string') {
        const acp = normalizeAcpJsonRpc(parsed, fallbackSeq, fallbackTimestamp);
        if (acp) return acp;
      }

      if (engineId === 'claude-code') {
        const claude = normalizeClaudeStreamEvent(parsed, fallbackSeq, fallbackTimestamp);
        if (claude) return claude;
      }

      if (engineId === 'codex') {
        const codex = normalizeCodexStreamEvent(parsed, fallbackSeq, fallbackTimestamp);
        if (codex) return codex;
      }

      const generic = normalizeGenericCliEvent(engineId, parsed, fallbackSeq, fallbackTimestamp);
      if (generic) return generic;

      const claudeFallback = normalizeClaudeStreamEvent(parsed, fallbackSeq, fallbackTimestamp);
      if (claudeFallback) return claudeFallback;
      const codexFallback = normalizeCodexStreamEvent(parsed, fallbackSeq, fallbackTimestamp);
      if (codexFallback) return codexFallback;

      return null;
    } catch {
      // Fall through to plain-text handling below.
    }
  }

  return {
    seq: fallbackSeq,
    timestamp: fallbackTimestamp,
    event: {
      type: 'text.delta',
      delta: `${rawLine}\n`,
    },
  };
}

/** Creates an empty initial projection hydrated with the engine's default slash catalog. */
export function createInitialSessionProjection(input: {
  sessionId: string;
  engineId: SshCodingAgentEngineId;
  workingDirectory: string;
  permissionMode: SshCodingAgentPermissionMode;
  reasoningEffort?: SshCodingAgentReasoningEffort;
  externalSessionId?: string;
}): SessionProjection {
  const descriptor = getEngineDescriptor(input.engineId);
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
    slashCommands: descriptor.capabilities.slashCommands,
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
  if (existingIndex >= 0) {
    return { messages: copy, index: existingIndex };
  }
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

function finalizeMessageParts(
  parts: readonly SshCodingAgentMessagePart[],
): readonly SshCodingAgentMessagePart[] {
  return parts.map((part) => (part.type === 'tool' ? part : { ...part, state: 'done' }));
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

  const base: SessionProjection = { ...projection, lastSeq: envelope.seq };
  return applyNormalizedEvent(base, envelope.event, envelope.timestamp, envelope.seq);
}

function applyNormalizedEvent(
  base: SessionProjection,
  event: NormalizedSessionEvent,
  timestamp: string,
  seq: number,
): SessionProjection {
  switch (event.type) {
    case 'batch': {
      let current = base;
      for (const child of event.events) {
        current = applyNormalizedEvent(current, child, timestamp, seq);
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
      return {
        ...base,
        state: event.state,
      };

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
        parts: appendStreamPart(target.parts, partKind, event.delta, `${seq}`),
      };
      return {
        ...base,
        activeTurnId: turnId,
        state: deriveInteractionState(base.pendingInteractions, 'running'),
        messages,
      };
    }

    case 'tool.start': {
      const turnId = event.turnId ?? base.activeTurnId ?? `turn-${seq}`;
      const { messages, index } = ensureStreamingAssistantMessage(
        base.messages,
        turnId,
        timestamp,
        base.modelName,
      );
      const target = messages[index];
      const existingToolIndex = target.tools.findIndex((tool) => tool.id === event.tool.id);
      const nextTools =
        existingToolIndex >= 0
          ? target.tools.map((tool, i) =>
              i === existingToolIndex ? { ...tool, ...event.tool } : tool,
            )
          : [...target.tools, event.tool];
      const hasToolPart = target.parts.some(
        (part) => part.type === 'tool' && part.toolId === event.tool.id,
      );
      const nextParts = hasToolPart
        ? target.parts
        : [
            ...target.parts,
            { id: `tool:${event.tool.id}`, type: 'tool' as const, toolId: event.tool.id },
          ];
      messages[index] = { ...target, tools: nextTools, parts: nextParts };
      return {
        ...base,
        activeTurnId: turnId,
        state: deriveInteractionState(base.pendingInteractions, 'running'),
        messages,
      };
    }

    case 'tool.update':
    case 'tool.result': {
      const turnId = event.turnId ?? base.activeTurnId ?? `turn-${seq}`;
      const { messages, index } = ensureStreamingAssistantMessage(
        base.messages,
        turnId,
        timestamp,
        base.modelName,
      );
      const target = messages[index];
      const existingToolIndex = target.tools.findIndex((tool) => tool.id === event.toolId);
      const updatedTool: SshCodingAgentToolCall =
        existingToolIndex >= 0
          ? {
              ...target.tools[existingToolIndex],
              ...(event.state ? { state: event.state } : {}),
              ...('title' in event && event.title ? { title: event.title } : {}),
              ...('input' in event && event.input !== undefined ? { input: event.input } : {}),
              ...(event.output !== undefined ? { output: event.output } : {}),
              ...(event.diff ? { diff: event.diff } : {}),
              ...(event.errorText !== undefined ? { errorText: event.errorText } : {}),
            }
          : {
              id: event.toolId,
              name: 'tool',
              state: event.state ?? 'completed',
              ...(event.output !== undefined ? { output: event.output } : {}),
              ...(event.diff ? { diff: event.diff } : {}),
              ...(event.errorText !== undefined ? { errorText: event.errorText } : {}),
            };
      const nextTools =
        existingToolIndex >= 0
          ? target.tools.map((tool, i) => (i === existingToolIndex ? updatedTool : tool))
          : [...target.tools, updatedTool];
      const hasToolPart = target.parts.some(
        (part) => part.type === 'tool' && part.toolId === event.toolId,
      );
      const nextParts = hasToolPart
        ? target.parts
        : [
            ...target.parts,
            { id: `tool:${event.toolId}`, type: 'tool' as const, toolId: event.toolId },
          ];
      messages[index] = { ...target, tools: nextTools, parts: nextParts };
      return {
        ...base,
        activeTurnId: turnId,
        messages,
      };
    }

    case 'file.diff': {
      const turnId = event.turnId ?? base.activeTurnId ?? `turn-${seq}`;
      const { messages, index } = ensureStreamingAssistantMessage(
        base.messages,
        turnId,
        timestamp,
        base.modelName,
      );
      const target = messages[index];
      const toolId = event.toolId ?? `diff:${seq}:${event.diff.path}`;
      const existingIndex = target.tools.findIndex((tool) => tool.id === toolId);
      const nextTool: SshCodingAgentToolCall =
        existingIndex >= 0
          ? { ...target.tools[existingIndex], diff: event.diff, state: 'completed' }
          : {
              id: toolId,
              name: 'file_diff',
              title: event.diff.path,
              state: 'completed',
              diff: event.diff,
            };
      const nextTools =
        existingIndex >= 0
          ? target.tools.map((tool, i) => (i === existingIndex ? nextTool : tool))
          : [...target.tools, nextTool];
      const hasToolPart = target.parts.some(
        (part) => part.type === 'tool' && part.toolId === toolId,
      );
      const nextParts = hasToolPart
        ? target.parts
        : [...target.parts, { id: `tool:${toolId}`, type: 'tool' as const, toolId }];
      messages[index] = { ...target, tools: nextTools, parts: nextParts };
      return {
        ...base,
        activeTurnId: turnId,
        messages,
      };
    }

    case 'interaction.request': {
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
      return {
        ...base,
        pendingInteractions: nextPending,
        state: deriveInteractionState(
          nextPending,
          base.activeTurnId
            ? 'running'
            : base.state === 'awaiting-approval' || base.state === 'awaiting-input'
              ? 'idle'
              : base.state,
        ),
      };
    }

    case 'slash.catalog':
      return {
        ...base,
        slashCommands: event.commands,
      };

    case 'queue.updated':
      return {
        ...base,
        queuedPrompts: event.queuedPrompts,
      };

    case 'turn.completed': {
      const messages = base.messages.map((msg) =>
        msg.role === 'assistant' && msg.status === 'streaming'
          ? {
              ...msg,
              status: 'success' as const,
              parts: finalizeMessageParts(msg.parts),
              ...(event.modelName ? { modelName: event.modelName } : {}),
              ...(event.usage ? { usage: event.usage } : {}),
            }
          : msg,
      );
      return {
        ...base,
        activeTurnId: null,
        ...(event.modelName ? { modelName: event.modelName } : {}),
        state:
          base.pendingInteractions.length > 0
            ? deriveInteractionState(base.pendingInteractions, 'idle')
            : 'idle',
        messages,
      };
    }

    case 'turn.cancelled': {
      const messages = base.messages.map((msg) =>
        msg.role === 'assistant' && msg.status === 'streaming'
          ? {
              ...msg,
              status: 'cancelled' as const,
              parts: finalizeMessageParts(msg.parts),
            }
          : msg,
      );
      return {
        ...base,
        activeTurnId: null,
        pendingInteractions: [],
        state: 'idle',
        messages,
      };
    }

    case 'error': {
      const messages = base.messages.map((msg) =>
        msg.role === 'assistant' && msg.status === 'streaming'
          ? {
              ...msg,
              status: 'error' as const,
              parts: finalizeMessageParts(msg.parts),
            }
          : msg,
      );
      return {
        ...base,
        activeTurnId: event.recoverable ? base.activeTurnId : null,
        state: 'failed',
        lastError: {
          ...(event.code ? { code: event.code } : {}),
          message: event.message,
          ...(event.recoverable !== undefined ? { recoverable: event.recoverable } : {}),
        },
        messages,
      };
    }
  }
}

export function buildPromptControlPayload(input: {
  requestId: string;
  text: string;
  mode: SshCodingAgentSendMode;
  permissionMode: SshCodingAgentPermissionMode;
  reasoningEffort?: SshCodingAgentReasoningEffort;
}): ClientControlPayload {
  return {
    kind: 'prompt',
    requestId: input.requestId,
    text: input.text,
    mode: input.mode,
    permissionMode: input.permissionMode,
    ...(input.reasoningEffort ? { reasoningEffort: input.reasoningEffort } : {}),
  };
}

export function buildInteractionControlPayload(input: {
  requestId: string;
  interactionId: string;
  response: SshCodingAgentInteractionResponse;
}): ClientControlPayload {
  return {
    kind: 'interaction_response',
    requestId: input.requestId,
    interactionId: input.interactionId,
    response: input.response,
  };
}

export function buildCancelControlPayload(
  requestId: string,
  reason?: string,
): ClientControlPayload {
  return {
    kind: 'cancel',
    requestId,
    ...(reason ? { reason } : {}),
  };
}

export function buildPermissionModeControlPayload(
  requestId: string,
  permissionMode: SshCodingAgentPermissionMode,
): ClientControlPayload {
  return {
    kind: 'set_permission_mode',
    requestId,
    permissionMode,
  };
}

export function buildReasoningEffortControlPayload(
  requestId: string,
  reasoningEffort: SshCodingAgentReasoningEffort,
): ClientControlPayload {
  return {
    kind: 'set_reasoning_effort',
    requestId,
    reasoningEffort,
  };
}

export function buildSlashCommandControlPayload(
  requestId: string,
  command: string,
  args?: string,
): ClientControlPayload {
  return {
    kind: 'slash_command',
    requestId,
    command,
    ...(args ? { args } : {}),
  };
}
