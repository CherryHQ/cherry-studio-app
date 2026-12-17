import type {
  SshCodingAgentEngineId,
  SshCodingAgentFileDiff,
  SshCodingAgentInteractionResponse,
  SshCodingAgentLifecycleState,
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

export {
  applyNormalizedEnvelope,
  createInitialSessionProjection,
  type SessionProjection,
} from './sessionReducer';

export type NormalizedSessionEvent =
  | {
      type: 'session.started';
      sessionId: string;
      engineId: SshCodingAgentEngineId;
      externalSessionId?: string;
      modelName?: string;
      workingDirectory?: string;
    }
  | { type: 'session.state'; state: SshCodingAgentLifecycleState; detail?: string }
  | { type: 'turn.started'; turnId: string; userPrompt?: string }
  | { type: 'text.delta'; turnId?: string; delta: string }
  | { type: 'reasoning.delta'; turnId?: string; delta: string }
  | { type: 'tool.start'; turnId?: string; tool: SshCodingAgentToolCall }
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
  | { type: 'file.diff'; turnId?: string; toolId?: string; diff: SshCodingAgentFileDiff }
  | { type: 'interaction.request'; interaction: SshCodingAgentPendingInteraction }
  | {
      type: 'interaction.resolved';
      interactionId: string;
      outcome: 'approved' | 'denied' | 'answered' | 'expired';
    }
  | { type: 'slash.catalog'; commands: readonly SshCodingAgentSlashCommand[] }
  | { type: 'queue.updated'; queuedPrompts: readonly string[] }
  | {
      type: 'turn.completed';
      turnId?: string;
      modelName?: string;
      usage?: SshCodingAgentUsageSummary;
    }
  | { type: 'turn.cancelled'; turnId?: string; reason?: string }
  | { type: 'error'; code?: string; message: string; recoverable?: boolean }
  | { type: 'heartbeat' }
  | { type: 'batch'; events: readonly NormalizedSessionEvent[] };

export type NormalizedEnvelope = {
  seq: number;
  timestamp: string;
  event: NormalizedSessionEvent;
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
  | { kind: 'cancel'; requestId: string; reason?: string }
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
  | { kind: 'slash_command'; requestId: string; command: string; args?: string };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const readString = (value: unknown): string | undefined =>
  typeof value === 'string' && value.length > 0 ? value : undefined;

const readNumber = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) ? value : undefined;

function makeApprovalEvent(
  id: string,
  title: string,
  timestamp: string,
  extra: {
    toolName?: string;
    description?: string;
    input?: unknown;
    diff?: SshCodingAgentFileDiff;
  },
): NormalizedSessionEvent {
  return {
    type: 'interaction.request',
    interaction: {
      id,
      kind: 'approval',
      title,
      ...(extra.toolName ? { toolName: extra.toolName } : {}),
      ...(extra.description ? { description: extra.description } : {}),
      ...(extra.input !== undefined ? { input: extra.input } : {}),
      ...(extra.diff ? { diff: extra.diff } : {}),
      createdAt: timestamp,
    },
  };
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
  const { additions, deletions } = computeUnifiedDiffStats(input.unifiedDiff);
  return {
    path: input.path,
    kind: input.kind ?? 'modify',
    ...(input.oldPath ? { oldPath: input.oldPath } : {}),
    unifiedDiff: input.unifiedDiff,
    additions,
    deletions,
  };
}

/** Synthesizes a minimal unified diff from old/new text when an agent omits a patch header. */
export function synthesizeUnifiedDiff(path: string, oldText: string, newText: string): string {
  const oldLines = oldText ? oldText.split('\n') : [];
  const newLines = newText ? newText.split('\n') : [];
  return [
    `--- a/${path}`,
    `+++ b/${path}`,
    `@@ -1,${oldLines.length} +1,${newLines.length} @@`,
    ...oldLines.map((line) => `-${line}`),
    ...newLines.map((line) => `+${line}`),
  ].join('\n');
}

/** Extracts a `SshCodingAgentFileDiff` from common tool/ACP/Codex/Claude/OpenCode diff payloads. */
export function extractFileDiffFromPayload(payload: unknown): SshCodingAgentFileDiff | undefined {
  if (!isRecord(payload)) return undefined;
  const path =
    readString(payload.path) ??
    readString(payload.file_path) ??
    readString(payload.filePath) ??
    readString(payload.filename);
  if (!path) return undefined;

  const rawDiff =
    readString(payload.unifiedDiff) ?? readString(payload.diff) ?? readString(payload.patch);
  if (rawDiff) {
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
  if (oldText !== undefined || newText !== undefined) {
    return normalizeFileDiff({
      path,
      kind: oldText === undefined ? 'create' : newText === undefined ? 'delete' : 'modify',
      unifiedDiff: synthesizeUnifiedDiff(path, oldText ?? '', newText ?? ''),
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
    const options = rawOptions.flatMap((option, optIdx) => {
      if (typeof option === 'string') return [{ id: option, label: option }];
      if (!isRecord(option)) return [];
      const label = readString(option.label) ?? readString(option.title) ?? readString(option.id);
      if (!label) return [];
      const description = readString(option.description);
      return [
        {
          id: readString(option.id) ?? label ?? `opt-${optIdx}`,
          label,
          ...(description ? { description } : {}),
        },
      ];
    });
    const header = readString(entry.header);
    items.push({
      id: readString(entry.id) ?? question ?? `q-${index}`,
      ...(header ? { header } : {}),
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
): NormalizedSessionEvent | null {
  const method = readString(parsed.method);
  const params = isRecord(parsed.params) ? parsed.params : undefined;
  if (!method || !params) return null;

  if (method === 'session/update') {
    const update = isRecord(params.update) ? params.update : params;
    const updateKind = readString(update.sessionUpdate) ?? readString(update.type);
    if (updateKind === 'agent_message_chunk' || updateKind === 'agent_thought_chunk') {
      const content = isRecord(update.content) ? update.content : update;
      const text = readString(content.text);
      return text
        ? {
            type: updateKind === 'agent_message_chunk' ? 'text.delta' : 'reasoning.delta',
            delta: text,
          }
        : null;
    }
    if (updateKind === 'tool_call') {
      const title = readString(update.title);
      const diff = extractFileDiffFromPayload(update);
      return {
        type: 'tool.start',
        tool: {
          id: readString(update.toolCallId) ?? `acp-tool-${seq}`,
          name: title ?? readString(update.kind) ?? 'tool',
          title,
          state: normalizeToolState(update.status, 'input-ready'),
          ...(update.rawInput !== undefined ? { input: update.rawInput } : {}),
          ...(diff ? { diff } : {}),
        },
      };
    }
    if (updateKind === 'tool_call_update') {
      const toolId = readString(update.toolCallId) ?? `acp-tool-${seq}`;
      const status = normalizeToolState(update.status, 'input-ready');
      let diff = extractFileDiffFromPayload(update);
      if (!diff && Array.isArray(update.content)) {
        const diffBlock = update.content.find((item) => isRecord(item) && item.type === 'diff');
        diff = extractFileDiffFromPayload(diffBlock);
      }
      if (status === 'completed' || status === 'failed') {
        const errorText = readString(update.error);
        return {
          type: 'tool.result',
          toolId,
          state: status,
          ...(update.rawOutput !== undefined ? { output: update.rawOutput } : {}),
          ...(diff ? { diff } : {}),
          ...(errorText ? { errorText } : {}),
        };
      }
      const title = readString(update.title);
      return {
        type: 'tool.update',
        toolId,
        state: status,
        ...(title ? { title } : {}),
        ...(update.rawInput !== undefined ? { input: update.rawInput } : {}),
        ...(update.rawOutput !== undefined ? { output: update.rawOutput } : {}),
        ...(diff ? { diff } : {}),
      };
    }
    if (updateKind === 'available_commands_update' && Array.isArray(update.availableCommands)) {
      const commands = update.availableCommands.flatMap((item): SshCodingAgentSlashCommand[] => {
        if (!isRecord(item)) return [];
        const rawName = readString(item.name);
        if (!rawName) return [];
        const hint = isRecord(item.input) ? readString(item.input.hint) : undefined;
        return [
          {
            name: rawName.startsWith('/') ? rawName : `/${rawName}`,
            description: readString(item.description) ?? '',
            ...(hint ? { argumentHint: hint } : {}),
            supportsInSession: true,
          },
        ];
      });
      return { type: 'slash.catalog', commands };
    }
  }

  if (method === 'session/request_permission') {
    const id =
      readString(parsed.id) ??
      (typeof parsed.id === 'number' ? String(parsed.id) : undefined) ??
      readString(params.requestId) ??
      `acp-perm-${seq}`;
    const toolCall = isRecord(params.toolCall) ? params.toolCall : undefined;
    const toolName = readString(toolCall?.kind);
    return makeApprovalEvent(
      id,
      readString(toolCall?.title) ?? readString(params.title) ?? toolName ?? 'Permission required',
      timestamp,
      {
        toolName,
        input: toolCall?.rawInput,
        diff: extractFileDiffFromPayload(toolCall ?? params),
      },
    );
  }

  return null;
}

function normalizeClaudeStreamEvent(
  parsed: Record<string, unknown>,
  seq: number,
  timestamp: string,
): NormalizedSessionEvent | null {
  const type = readString(parsed.type);
  if (type === 'system' && readString(parsed.subtype) === 'init') {
    const sessionId = readString(parsed.session_id);
    return {
      type: 'session.started',
      sessionId: sessionId ?? `claude-${seq}`,
      engineId: 'claude-code',
      externalSessionId: sessionId,
      modelName: readString(parsed.model),
      workingDirectory: readString(parsed.cwd),
    };
  }
  if (type === 'content_block_delta' && isRecord(parsed.delta)) {
    const deltaType = readString(parsed.delta.type);
    if (deltaType === 'text_delta' && typeof parsed.delta.text === 'string') {
      return { type: 'text.delta', delta: parsed.delta.text };
    }
    if (deltaType === 'thinking_delta' && typeof parsed.delta.thinking === 'string') {
      return { type: 'reasoning.delta', delta: parsed.delta.thinking };
    }
  }
  if (type === 'assistant' && isRecord(parsed.message) && Array.isArray(parsed.message.content)) {
    const events: NormalizedSessionEvent[] = [];
    for (let index = 0; index < parsed.message.content.length; index += 1) {
      const block = parsed.message.content[index];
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
        const diff = extractFileDiffFromPayload(block.input);
        events.push({
          type: 'tool.start',
          tool: {
            id: readString(block.id) ?? `tool-${seq}-${index}`,
            name: readString(block.name) ?? 'tool',
            state: 'input-ready',
            ...(block.input !== undefined ? { input: block.input } : {}),
            ...(diff ? { diff } : {}),
          },
        });
      }
    }
    if (events.length === 1) return events[0];
    if (events.length > 1) return { type: 'batch', events };
  }
  if (type === 'tool_result' || (type === 'user' && isRecord(parsed.message))) {
    const resultBlock =
      type === 'tool_result'
        ? parsed
        : isRecord(parsed.message) && Array.isArray(parsed.message.content)
          ? parsed.message.content.find((entry) => isRecord(entry) && entry.type === 'tool_result')
          : undefined;
    if (isRecord(resultBlock)) {
      const isError = resultBlock.is_error === true;
      const diff = extractFileDiffFromPayload(resultBlock);
      return {
        type: 'tool.result',
        toolId: readString(resultBlock.tool_use_id) ?? readString(resultBlock.id) ?? `tool-${seq}`,
        state: isError ? 'failed' : 'completed',
        output: resultBlock.content,
        ...(diff ? { diff } : {}),
        ...(isError && typeof resultBlock.content === 'string'
          ? { errorText: resultBlock.content }
          : {}),
      };
    }
  }
  if (type === 'control_request') {
    const request = isRecord(parsed.request) ? parsed.request : parsed;
    const id = readString(parsed.request_id) ?? readString(request.id) ?? `perm-${seq}`;
    const questions = normalizeQuestionItems(request.questions);
    if (questions.length > 0) {
      return {
        type: 'interaction.request',
        interaction: {
          id,
          kind: 'question',
          title: readString(request.title) ?? questions[0].question,
          questions,
          createdAt: timestamp,
        },
      };
    }
    const toolName = readString(request.tool_name) ?? readString(request.toolName);
    return makeApprovalEvent(
      id,
      readString(request.title) ?? toolName ?? 'Approval required',
      timestamp,
      {
        toolName,
        description: readString(request.description),
        input: request.input,
        diff: extractFileDiffFromPayload(request.input ?? request),
      },
    );
  }
  if (type === 'result') {
    if (parsed.is_error === true || parsed.subtype === 'error_during_execution') {
      return {
        type: 'error',
        code: readString(parsed.subtype),
        message: readString(parsed.result) ?? 'Remote agent execution failed',
        recoverable: true,
      };
    }
    return {
      type: 'turn.completed',
      modelName: readString(parsed.model),
      usage: normalizeUsage(parsed.usage ?? parsed),
    };
  }
  return null;
}

function normalizeCodexStreamEvent(
  parsed: Record<string, unknown>,
  seq: number,
): NormalizedSessionEvent | null {
  const type = readString(parsed.type);
  if (type === 'thread.started') {
    const threadId = readString(parsed.thread_id);
    return {
      type: 'session.started',
      sessionId: threadId ?? `codex-${seq}`,
      engineId: 'codex',
      externalSessionId: threadId,
    };
  }
  if (type === 'turn.started') {
    return { type: 'turn.started', turnId: readString(parsed.turn_id) ?? `turn-${seq}` };
  }
  if (
    (type === 'item.started' || type === 'item.updated' || type === 'item.completed') &&
    isRecord(parsed.item)
  ) {
    const item = parsed.item;
    const itemType = readString(item.type);
    const itemId = readString(item.id) ?? `codex-item-${seq}`;
    if (itemType === 'agent_message' || itemType === 'reasoning') {
      const text = readString(item.text);
      return text
        ? { type: itemType === 'agent_message' ? 'text.delta' : 'reasoning.delta', delta: text }
        : null;
    }
    if (itemType === 'command_execution') {
      const command = readString(item.command);
      if (type === 'item.started') {
        return {
          type: 'tool.start',
          tool: {
            id: itemId,
            name: 'bash',
            title: command,
            state: 'input-ready',
            input: { command },
          },
        };
      }
      if (type === 'item.completed') {
        const exitCode = readNumber(item.exit_code);
        return {
          type: 'tool.result',
          toolId: itemId,
          state: exitCode !== undefined && exitCode !== 0 ? 'failed' : 'completed',
          output: { command, exitCode, stdout: readString(item.aggregated_output) ?? '' },
        };
      }
    }
    if (itemType === 'file_change') {
      const changes = Array.isArray(item.changes) ? item.changes : [item];
      const firstChange = changes.find(isRecord);
      const diff = extractFileDiffFromPayload(firstChange ?? item);
      if (type === 'item.completed' && diff) return { type: 'file.diff', toolId: itemId, diff };
      if (type === 'item.started') {
        return {
          type: 'tool.start',
          tool: {
            id: itemId,
            name: 'edit_file',
            title: readString(firstChange?.path),
            state: 'input-ready',
            ...(diff ? { diff } : {}),
          },
        };
      }
    }
  }
  if (type === 'turn.completed') {
    return { type: 'turn.completed', usage: normalizeUsage(parsed.usage) };
  }
  if (type === 'turn.failed') {
    const error = isRecord(parsed.error) ? parsed.error : parsed;
    return {
      type: 'error',
      message: readString(error.message) ?? 'Codex turn failed',
      recoverable: true,
    };
  }
  return null;
}

function normalizeGenericCliEvent(
  engineId: SshCodingAgentEngineId,
  parsed: Record<string, unknown>,
  seq: number,
  timestamp: string,
): NormalizedSessionEvent | null {
  const type = readString(parsed.type);
  if (type === 'init') {
    const extId = readString(parsed.session_id) ?? readString(parsed.sessionId);
    return {
      type: 'session.started',
      sessionId: extId ?? `${engineId}-${seq}`,
      engineId,
      externalSessionId: extId,
      modelName: readString(parsed.model),
    };
  }
  if (type === 'message' || type === 'text' || type === 'thought' || type === 'reasoning') {
    if ((type === 'message' || type === 'text') && readString(parsed.role) === 'user') return null;
    const text = readString(parsed.content) ?? readString(parsed.text) ?? readString(parsed.delta);
    return text
      ? {
          type: type === 'thought' || type === 'reasoning' ? 'reasoning.delta' : 'text.delta',
          delta: text,
        }
      : null;
  }
  if (type === 'tool_use') {
    const input = parsed.parameters ?? parsed.input;
    const diff = extractFileDiffFromPayload(input ?? parsed);
    return {
      type: 'tool.start',
      tool: {
        id: readString(parsed.tool_id) ?? readString(parsed.id) ?? `tool-${seq}`,
        name: readString(parsed.tool_name) ?? readString(parsed.name) ?? 'tool',
        state: 'input-ready',
        ...(input !== undefined ? { input } : {}),
        ...(diff ? { diff } : {}),
      },
    };
  }
  if (type === 'tool_result') {
    const failed = parsed.status === 'error' || parsed.is_error === true;
    const errorText = failed ? readString(parsed.error) : undefined;
    const diff = extractFileDiffFromPayload(parsed.output ?? parsed);
    return {
      type: 'tool.result',
      toolId: readString(parsed.tool_id) ?? readString(parsed.id) ?? `tool-${seq}`,
      state: failed ? 'failed' : 'completed',
      output: parsed.output ?? parsed.content,
      ...(diff ? { diff } : {}),
      ...(errorText ? { errorText } : {}),
    };
  }
  if (type === 'patch' || type === 'file_diff') {
    const diff = extractFileDiffFromPayload(parsed);
    return diff ? { type: 'file.diff', diff } : null;
  }
  if (type === 'permission') {
    const toolName = readString(parsed.tool);
    return makeApprovalEvent(
      readString(parsed.id) ?? `perm-${seq}`,
      readString(parsed.title) ?? toolName ?? 'Approval required',
      timestamp,
      { toolName, input: parsed.input, diff: extractFileDiffFromPayload(parsed) },
    );
  }
  if (type === 'result' || type === 'step_finish') {
    return {
      type: 'turn.completed',
      modelName: readString(parsed.model),
      usage: normalizeUsage(parsed.stats ?? parsed.usage),
    };
  }
  if (type === 'error') {
    return {
      type: 'error',
      code: readString(parsed.code),
      message: readString(parsed.message) ?? 'Remote agent error',
      recoverable: true,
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
        return {
          seq,
          timestamp: readString(parsed.timestamp) ?? fallbackTimestamp,
          event: parsed.event as NormalizedSessionEvent,
        };
      }

      const event =
        (parsed.jsonrpc === '2.0' || typeof parsed.method === 'string'
          ? normalizeAcpJsonRpc(parsed, fallbackSeq, fallbackTimestamp)
          : null) ??
        (engineId === 'claude-code'
          ? normalizeClaudeStreamEvent(parsed, fallbackSeq, fallbackTimestamp)
          : engineId === 'codex'
            ? normalizeCodexStreamEvent(parsed, fallbackSeq)
            : null) ??
        normalizeGenericCliEvent(engineId, parsed, fallbackSeq, fallbackTimestamp) ??
        (engineId !== 'claude-code'
          ? normalizeClaudeStreamEvent(parsed, fallbackSeq, fallbackTimestamp)
          : null) ??
        (engineId !== 'codex' ? normalizeCodexStreamEvent(parsed, fallbackSeq) : null);

      return event ? { seq: fallbackSeq, timestamp: fallbackTimestamp, event } : null;
    } catch {
      // Fall through to plain-text handling below.
    }
  }

  return {
    seq: fallbackSeq,
    timestamp: fallbackTimestamp,
    event: { type: 'text.delta', delta: `${rawLine}\n` },
  };
}
