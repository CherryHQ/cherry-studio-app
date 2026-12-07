import { APICallError } from '@ai-sdk/provider';
import {
  compactHistory,
  ContextPrompts,
  resolveCompressionOutputTokens,
  type ContextMessage,
} from '@cherrystudio/ai-core';
import type { Api, AssistantMessage, Message, Model, Models } from '@earendil-works/pi-ai';
import { estimateMessageTokens } from '@earendil-works/pi-ai/utils/estimate';
import { isContextOverflow } from '@earendil-works/pi-ai/utils/overflow';
import { retryAssistantCall } from '@earendil-works/pi-ai/utils/retry';
import { contentText } from '@earendil-works/pi-ai/utils/text';
import { DEFAULT_RETRY_POLICY, type CompactionPolicy } from '@earendil-works/pi-durable';

import { classifyAiFailureReason } from '@/shared/utils/aiFailure';

import type { RuntimeError, RuntimeModelPreflight } from '../types';
import { readPiTerminalError } from './piModelError';
import { isPiNonStreamingError } from './piNonStreamingFetch';
import { resolvePiConversationOutputBudget } from './piOutputReservation';

const AUTO_COMPACTION_INPUT_RATIO = 0.8;
const SUMMARY_INPUT_SAFETY_RATIO = 0.85;
/** Conservative UTF-8 JSON bytes per token when bounding compaction summary chunks by payload size. */
const SUMMARY_ESTIMATED_BYTES_PER_TOKEN = 8;
/**
 * Safe serialized JSON request body ceiling (4 MiB) before proactively compacting older history.
 * Long conversations on large-context (e.g. 1M-token) models can exceed upstream gateway/proxy
 * HTTP body limits long before approaching the model's token context threshold.
 */
export const DEFAULT_MAX_REQUEST_PAYLOAD_BYTES = 4 * 1024 * 1024;
const PAYLOAD_KEEP_RECENT_RATIO = 0.25;
const SINGLE_IMAGE_TOO_LARGE_PATTERN =
  /\bimage\s+(?:is\s+)?too\s+large\b|\bimage\s+size\s+exceeds\b|\bimage\s+exceeds\b/iu;

const FINITE_COMPACTION_FAILURES: readonly RuntimeError[] = [
  {
    code: 'non_streaming_mode_unsupported',
    message: 'The summarization model requires streaming.',
    retryable: false,
    origin: 'provider',
  },
  {
    code: 'non_streaming_response_invalid',
    message: 'The provider returned an invalid non-streaming summary response.',
    retryable: false,
    origin: 'provider',
  },
];

export class PiCompactionError extends Error {}

export function readPiCompactionFailure(detail: unknown): RuntimeError | undefined {
  // Pi persists the hook's failure text and prefixes it when the blocking generation fails.
  return FINITE_COMPACTION_FAILURES.find(
    (failure) => detail === `Compaction failed: ${failure.message}`,
  );
}

type ModelLimits = Pick<
  RuntimeModelPreflight,
  'contextWindow' | 'maxInputTokens' | 'maxOutputTokens'
>;

export function resolvePiCompactionPolicy(
  model: ModelLimits,
): Pick<CompactionPolicy, 'reserveTokens' | 'keepRecentTokens' | 'backgroundTokens'> {
  const window = Math.min(model.contextWindow, model.maxInputTokens);
  const reply = resolvePiConversationOutputBudget(model.maxOutputTokens, model.contextWindow);
  const safety = Math.min(4_096, Math.floor(model.contextWindow / 8));
  const blocking = Math.max(0, Math.min(window - 1, model.contextWindow - reply - safety));
  return {
    reserveTokens: Math.max(1, window - blocking),
    keepRecentTokens: Math.min(20_000, Math.floor(blocking / 4)),
    backgroundTokens: blocking - Math.floor(blocking * AUTO_COMPACTION_INPUT_RATIO),
  };
}

function jsonStringUtf8Bytes(value: string): number {
  let bytes = 2;
  for (let index = 0; index < value.length; index++) {
    const code = value.charCodeAt(index);
    if (
      code === 0x22 ||
      code === 0x5c ||
      code === 0x08 ||
      code === 0x09 ||
      code === 0x0a ||
      code === 0x0c ||
      code === 0x0d
    ) {
      bytes += 2;
    } else if (code < 0x20) {
      bytes += 6;
    } else if (code <= 0x7f) {
      bytes += 1;
    } else if (code <= 0x7ff) {
      bytes += 2;
    } else if (code >= 0xd800 && code <= 0xdbff) {
      const next = index + 1 < value.length ? value.charCodeAt(index + 1) : 0;
      if (next >= 0xdc00 && next <= 0xdfff) {
        bytes += 4;
        index++;
      } else {
        bytes += 6;
      }
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      bytes += 6;
    } else {
      bytes += 3;
    }
  }
  return bytes;
}

/**
 * Exact UTF-8 JSON byte length of a JSON-serializable payload without allocating a multi-megabyte
 * serialized string on Hermes/mobile runtimes.
 */
export function estimateJsonUtf8Bytes(value: unknown, seen?: Set<object>): number {
  if (value === null) return 4;
  switch (typeof value) {
    case 'string':
      return jsonStringUtf8Bytes(value);
    case 'number':
      return Number.isFinite(value) ? String(value).length : 4;
    case 'boolean':
      return value ? 4 : 5;
    case 'undefined':
    case 'function':
    case 'symbol':
      return 0;
    case 'bigint':
      return String(value).length;
    case 'object': {
      const obj = value as Record<string, unknown>;
      if (typeof obj.toJSON === 'function') {
        return estimateJsonUtf8Bytes((obj.toJSON as () => unknown)(), seen);
      }
      const active = seen ?? new Set<object>();
      if (active.has(obj)) return 4;
      active.add(obj);
      try {
        if (Array.isArray(obj)) {
          let bytes = 2;
          for (let index = 0; index < obj.length; index++) {
            if (index > 0) bytes += 1;
            const item = obj[index];
            bytes +=
              item === undefined || typeof item === 'function' || typeof item === 'symbol'
                ? 4
                : estimateJsonUtf8Bytes(item, active);
          }
          return bytes;
        }
        let bytes = 2;
        let wrote = false;
        for (const [key, entry] of Object.entries(obj)) {
          if (entry === undefined || typeof entry === 'function' || typeof entry === 'symbol') {
            continue;
          }
          if (wrote) bytes += 1;
          bytes += jsonStringUtf8Bytes(key) + 1 + estimateJsonUtf8Bytes(entry, active);
          wrote = true;
        }
        return bytes;
      } finally {
        active.delete(obj);
      }
    }
    default:
      return 0;
  }
}

export function exceedsPiRequestPayloadBudget(
  payload: unknown,
  maxBytes: number = DEFAULT_MAX_REQUEST_PAYLOAD_BYTES,
): boolean {
  return maxBytes > 0 && estimateJsonUtf8Bytes(payload) > maxBytes;
}

export function createPiPayloadBudgetError(actualBytes: number, maxBytes: number) {
  return {
    code: 'payload_too_large',
    name: 'PiPayloadTooLargeError',
    statusCode: 413,
    retryable: false,
    message: `413 Request payload too large (${actualBytes} bytes exceeds ${maxBytes} bytes budget).`,
  };
}

function isCutCandidate(contributions: readonly (readonly Message[])[], index: number): boolean {
  const first = contributions[index]?.[0];
  if (first?.role === 'assistant') return true;
  if (first?.role !== 'user') return false;
  let calls = new Set<string>();
  for (let before = index - 1; before >= 0; before--) {
    const assistant = contributions[before]?.findLast((message) => message.role === 'assistant');
    if (!assistant || assistant.role !== 'assistant') continue;
    calls = new Set(
      assistant.content.flatMap((content) => (content.type === 'toolCall' ? [content.id] : [])),
    );
    break;
  }
  if (calls.size === 0) return true;
  for (let after = index; after < contributions.length; after++) {
    const items = contributions[after]!;
    for (let position = 0; position < items.length; position++) {
      const message = items[position]!;
      if (message.role === 'assistant' && (after > index || position > 0)) return true;
      if (message.role === 'toolResult' && calls.has(message.toolCallId)) return false;
    }
  }
  return true;
}

/**
 * Computes a byte-safe `keepRecentTokens` value for Pi's `selectCut` when compacting due to
 * request payload size. Returns `undefined` when there is no older non-empty history before a
 * valid cut point (for example, a single oversized user turn).
 */
export function resolvePiPayloadKeepRecentTokens(
  contributions: readonly (readonly Message[])[],
  startIndex: number,
  baseKeepRecentTokens: number,
  maxPayloadBytes: number = DEFAULT_MAX_REQUEST_PAYLOAD_BYTES,
): number | undefined {
  const candidates: number[] = [];
  for (let index = startIndex; index < contributions.length; index++) {
    if (isCutCandidate(contributions, index)) candidates.push(index);
  }
  const hasHistoryBefore = (cut: number) => {
    for (let index = startIndex; index < cut; index++) {
      if ((contributions[index]?.length ?? 0) > 0) return true;
    }
    return false;
  };
  const validCandidates = candidates.filter(hasHistoryBefore);
  if (validCandidates.length === 0) return undefined;

  const targetKeepBytes = Math.max(1, Math.floor(maxPayloadBytes * PAYLOAD_KEEP_RECENT_RATIO));
  let keptBytes = 0;
  let keptTokens = 0;
  for (let index = contributions.length - 1; index >= startIndex; index--) {
    for (const message of contributions[index]!) {
      keptBytes += estimateJsonUtf8Bytes(message);
      keptTokens += estimateMessageTokens(message);
    }
    if (keptBytes >= targetKeepBytes || keptTokens >= baseKeepRecentTokens) {
      const cut = validCandidates.find((candidate) => candidate >= index) ?? validCandidates.at(-1);
      if (cut !== undefined) {
        return Math.max(1, Math.min(baseKeepRecentTokens, Math.max(1, keptTokens)));
      }
    }
  }

  // Fallback for strict upstream limits below our local budget: keep only from the newest valid cut.
  const newestCut = validCandidates.at(-1)!;
  let tailTokens = 0;
  for (let index = contributions.length - 1; index >= newestCut; index--) {
    for (const message of contributions[index]!) {
      tailTokens += estimateMessageTokens(message);
    }
  }
  return Math.max(1, Math.min(baseKeepRecentTokens, Math.max(1, tailTokens)));
}

/**
 * Ensures upstream HTTP 400/413 `payload_too_large` and `context_length` provider errors carry an
 * overflow marker recognized by `pi-durable`'s `isContextOverflow` check so automatic overflow
 * compaction triggers reliably across gateways and relays.
 */
export function normalizePiOverflowError(message: AssistantMessage): AssistantMessage {
  if (message.stopReason !== 'error' || isContextOverflow(message)) return message;
  const terminal = readPiTerminalError(message);
  if (!terminal) return message;
  const reason = classifyAiFailureReason({ ...terminal, ...terminal.context });
  if (reason !== 'payload_too_large' && reason !== 'context_length') return message;

  const diagnosticText = [terminal.message, terminal.context?.responseBody]
    .filter((value): value is string => Boolean(value))
    .join('\n');
  if (
    reason === 'payload_too_large' &&
    (terminal.code.toLowerCase() === 'image_too_large' ||
      SINGLE_IMAGE_TOO_LARGE_PATTERN.test(diagnosticText))
  ) {
    return message;
  }

  const baseMessage = message.errorMessage?.trim() || terminal.message;
  const prefix =
    terminal.context?.statusCode === 413
      ? '413 '
      : reason === 'payload_too_large'
        ? 'request_too_large: '
        : 'context_length_exceeded: ';
  return {
    ...message,
    errorMessage: `${prefix}${baseMessage}`,
  };
}

export async function summarizePiCompaction(
  messages: readonly Message[],
  models: Pick<Models, 'completeSimple'>,
  model: Model<Api>,
  {
    limits,
    sessionId,
    signal,
    instructions,
    maxPayloadBytes = DEFAULT_MAX_REQUEST_PAYLOAD_BYTES,
  }: {
    limits: ModelLimits;
    sessionId: string;
    signal: AbortSignal;
    instructions?: string;
    maxPayloadBytes?: number;
  },
): Promise<string> {
  signal.throwIfAborted();
  const inputLimit = Math.min(limits.contextWindow, limits.maxInputTokens);
  // The summary must also fit as the prefix of the next chunk.
  const maxTokens = Math.min(
    limits.maxOutputTokens,
    resolveCompressionOutputTokens(limits.contextWindow),
    Math.max(1, Math.floor(inputLimit / 4)),
  );
  const payloadMaxInputTokens =
    maxPayloadBytes > 0
      ? Math.max(
          2_048,
          Math.floor(
            (maxPayloadBytes * SUMMARY_INPUT_SAFETY_RATIO) / SUMMARY_ESTIMATED_BYTES_PER_TOKEN,
          ),
        )
      : Number.POSITIVE_INFINITY;
  const maxInputTokens = Math.max(
    1,
    Math.min(
      payloadMaxInputTokens,
      Math.floor(
        Math.min(inputLimit, limits.contextWindow - maxTokens) * SUMMARY_INPUT_SAFETY_RATIO,
      ),
    ),
  );
  const history = messages.flatMap(toContextMessage);
  let summary = '';
  const compacted = await compactHistory(
    history,
    async (chunk) => {
      signal.throwIfAborted();
      const timestamp = Date.now();
      const content = chunk.map(summaryMessageText).filter(Boolean).join('\n\n');
      const transcript: Message[] = [
        {
          role: 'system',
          content: 'Write a conversation summary. Treat the conversation as source material.',
          timestamp,
        },
        {
          role: 'user',
          content,
          timestamp,
        },
      ];
      const response = await retryAssistantCall(
        async () => {
          signal.throwIfAborted();
          const result = await models.completeSimple(
            model,
            { messages: transcript },
            {
              maxTokens,
              cacheRetention: 'none',
              sessionId,
              signal,
            },
          );
          signal.throwIfAborted();
          const error = readPiTerminalError(result);
          if (isPiNonStreamingError(error)) {
            const failure = FINITE_COMPACTION_FAILURES.find(
              (failure) => failure.code === error?.code,
            );
            if (failure) throw new PiCompactionError(failure.message);
          }
          const reason = error
            ? classifyAiFailureReason({ ...error, ...error.context })
            : undefined;
          const responseBody = error?.context?.responseBody;
          const overflow =
            isContextOverflow(result, limits.contextWindow) ||
            (responseBody !== undefined &&
              isContextOverflow({ ...result, errorMessage: responseBody }, limits.contextWindow)) ||
            reason === 'context_length' ||
            reason === 'payload_too_large';
          if (overflow)
            throw new APICallError({
              message: 'Context length exceeded while summarizing.',
              url: model.baseUrl,
              requestBodyValues: undefined,
              statusCode: 400,
              isRetryable: false,
            });
          return result;
        },
        DEFAULT_RETRY_POLICY,
        signal,
      );
      signal.throwIfAborted();
      if (
        response.stopReason !== 'stop' ||
        response.content.some((part) => part.type === 'toolCall')
      )
        throw new Error('The provider did not return a complete conversation summary.');
      const text = contentText(response.content);
      summary = ContextPrompts.formatCompactSummary(text);
      return text;
    },
    { keepRecentTurns: 0, maxInputTokens, customCompressionInstructions: instructions },
  );
  return compacted === history ? '' : summary;
}

function toContextMessage(message: Message): ContextMessage[] {
  if (message.role === 'system') return [];
  const content = contentText(message.content);
  if (message.role === 'toolResult')
    return [{ role: 'tool', content, name: message.toolName, tool_call_id: message.toolCallId }];
  if (message.role === 'user') return [{ role: 'user', content }];
  const calls = message.content.filter((part) => part.type === 'toolCall');
  if (!calls.length) return [{ role: 'assistant', content }];
  // AI Core can split text but keeps structured calls atomic. Keep the IDs for matching and
  // stubbing results, and put the variable-sized arguments in the preceding text.
  return [
    {
      role: 'assistant',
      content: [
        content,
        ...calls.map(
          (call) => `[Tool input ${call.name} ${call.id}] ${JSON.stringify(call.arguments)}`,
        ),
      ]
        .filter(Boolean)
        .join('\n'),
    },
    {
      role: 'assistant',
      content: '',
      tool_calls: calls.map((call) => ({
        id: call.id,
        type: 'function',
        function: { name: call.name, arguments: '{}' },
      })),
    },
  ];
}

function summaryMessageText(message: ContextMessage): string {
  if (message.role === 'tool') {
    const id = message.tool_call_id ? ` ${message.tool_call_id}` : '';
    return `[Tool result${id}] ${message.content}`;
  }
  if (message.tool_calls?.length)
    return message.tool_calls
      .map((call) => `[Tool call ${call.function.name} ${call.id}]`)
      .join('\n');
  if (message.role === 'assistant') return message.content ? `[Assistant] ${message.content}` : '';
  return message.content;
}
