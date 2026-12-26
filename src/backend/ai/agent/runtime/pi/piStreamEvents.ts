import type {
  Api,
  AssistantMessage,
  AssistantMessageEvent,
  JsonObject,
  JsonValue,
  Model,
  Usage,
} from '@earendil-works/pi-ai';

import { readAiErrorMetadata } from '@/backend/utils/normalizeAiError';

import type { RuntimeUsage, RuntimeUsageReport } from '../types';

/** Native tokens include cached input in total input; keep the existing analytics convention. */
export function piDurableUsage(usage: Usage): RuntimeUsage {
  const inputTokens = usage.input + usage.cacheRead + usage.cacheWrite;
  return {
    inputTokens,
    outputTokens: usage.output,
    totalTokens: usage.totalTokens || inputTokens + usage.output,
    noCacheTokens: usage.input,
    cacheReadTokens: usage.cacheRead,
    cacheWriteTokens: usage.cacheWrite,
    ...(usage.reasoning !== undefined ? { reasoningTokens: usage.reasoning } : {}),
  };
}

export type PiStreamErrorEvent = Extract<AssistantMessageEvent, { type: 'error' }>;

/** The partial result before a source emits anything, matching pi-ai's initial message. */
export function emptyAssistantMessage(model: Model<Api>): AssistantMessage {
  return {
    role: 'assistant',
    api: model.api,
    provider: model.provider,
    model: model.id,
    content: [],
    stopReason: 'stop',
    timestamp: Date.now(),
    usage: {
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 0,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    },
  };
}

/** Signed or redacted blocks count as content even without visible text. */
export function hasResponseContent(message: AssistantMessage): boolean {
  return message.content.some((block) => {
    if (block.type === 'text') return block.text.length > 0 || !!block.textSignature;
    if (block.type === 'thinking') {
      return block.thinking.length > 0 || !!block.thinkingSignature || !!block.redacted;
    }
    return true;
  });
}

/** Text or thinking lifecycle events that carry no content yet. */
export function isEmptyContentEvent(event: AssistantMessageEvent): boolean {
  switch (event.type) {
    case 'text_start':
    case 'thinking_start':
      return !hasResponseContent(event.partial);
    case 'text_delta':
    case 'thinking_delta':
      return event.delta.length === 0 && !hasResponseContent(event.partial);
    case 'text_end':
    case 'thinking_end':
      return event.content.length === 0 && !hasResponseContent(event.partial);
    default:
      return false;
  }
}

/** Diagnostics are JSON; drop absent fields and detach provider objects. */
function jsonDetails(values: Record<string, unknown>): JsonObject {
  const details: JsonObject = {};
  for (const [key, value] of Object.entries(values)) {
    try {
      const serialized = JSON.stringify(value);
      if (serialized !== undefined) details[key] = JSON.parse(serialized) as JsonValue;
    } catch {
      details[key] = String(value);
    }
  }
  return details;
}

export function errorRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object'
    ? (value as Record<string, unknown>)
    : undefined;
}

/** Terminalize a thrown error as a provider failure appended to the partial result. */
export function providerErrorEvent(
  partial: AssistantMessage,
  error: unknown,
  aborted = false,
  modelError = readAiErrorMetadata(error),
): PiStreamErrorEvent {
  const record = errorRecord(error);
  // Normalized failures are plain objects; read their fields instead of stringifying them.
  const message =
    error instanceof Error
      ? error.message
      : typeof record?.message === 'string'
        ? record.message
        : String(error);
  const name =
    error instanceof Error ? error.name : typeof record?.name === 'string' ? record.name : 'Error';
  const code = record?.code ?? record?.type;
  const reason = aborted ? 'aborted' : 'error';
  return {
    type: 'error',
    reason,
    error: {
      ...partial,
      stopReason: reason,
      errorMessage: message,
      diagnostics: [
        ...(partial.diagnostics ?? []),
        {
          type: 'provider_response_failure',
          timestamp: Date.now(),
          error: {
            name,
            message,
            ...(typeof code === 'string' || typeof code === 'number' ? { code } : {}),
          },
          details: jsonDetails({
            status: record?.statusCode ?? record?.status,
            body: record?.error ?? record?.body,
            retryable: record?.retryable,
            // The attempt's status, code and retry flag above are owned by Pi and Auto.
            modelError,
            ...(record?.isUpstreamRateLimit === true ? { isUpstreamRateLimit: true } : {}),
          }),
        },
      ],
    },
  };
}

// Pi checks context overflow separately, then uses the last provider diagnostic for retries.
// Auto has already spent its retry budget or committed output when an error reaches Pi.
export function terminalAutoError(event: PiStreamErrorEvent): PiStreamErrorEvent {
  const diagnostics = [...(event.error.diagnostics ?? [])];
  const index = diagnostics.findLastIndex((entry) => entry.type === 'provider_response_failure');
  if (index < 0) {
    diagnostics.push({
      type: 'provider_response_failure',
      timestamp: Date.now(),
      details: { retryable: false },
    });
  } else {
    const failure = diagnostics[index]!;
    diagnostics[index] = { ...failure, details: { ...failure.details, retryable: false } };
  }
  return { ...event, error: { ...event.error, diagnostics } };
}

export async function* measuredStream(
  source: AsyncIterable<AssistantMessageEvent>,
  startedAt: number,
  report: (
    usage: RuntimeUsageReport['usage'],
    metrics: RuntimeUsageReport['metrics'],
  ) => Promise<void>,
): AsyncIterable<AssistantMessageEvent> {
  let firstTokenAt: number | undefined;
  let thinkingAt: number | undefined;
  let thinkingMs = 0;
  for await (const event of source) {
    const now = Date.now();
    if (
      ((event.type === 'text_delta' || event.type === 'thinking_delta') &&
        !isEmptyContentEvent(event)) ||
      event.type === 'toolcall_delta'
    )
      firstTokenAt ??= now;
    if (event.type === 'thinking_start') thinkingAt ??= now;
    if (event.type === 'thinking_end' && thinkingAt !== undefined) {
      thinkingMs += now - thinkingAt;
      thinkingAt = undefined;
    }
    if (event.type === 'done' || event.type === 'error') {
      const message = event.type === 'done' ? event.message : event.error;
      const usage = piDurableUsage(message.usage);
      if ((usage.totalTokens ?? 0) > 0)
        await report(usage, {
          timeCompletionMs: Math.max(0, now - startedAt),
          ...(firstTokenAt !== undefined
            ? { timeFirstTokenMs: Math.max(0, firstTokenAt - startedAt) }
            : {}),
          ...(thinkingMs || thinkingAt !== undefined
            ? {
                timeThinkingMs: Math.max(
                  0,
                  thinkingMs + (thinkingAt !== undefined ? now - thinkingAt : 0),
                ),
              }
            : {}),
        });
    }
    yield event;
  }
}
