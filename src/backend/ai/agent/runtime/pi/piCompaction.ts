import { APICallError } from '@ai-sdk/provider';
import {
  compactHistory,
  ContextPrompts,
  resolveCompressionOutputTokens,
  type ContextMessage,
} from '@cherrystudio/ai-core';
import type { Api, AssistantMessage, Message, Model, Models } from '@earendil-works/pi-ai';
import { isContextOverflow } from '@earendil-works/pi-ai/utils/overflow';
import { retryAssistantCall } from '@earendil-works/pi-ai/utils/retry';
import { contentText } from '@earendil-works/pi-ai/utils/text';
import { DEFAULT_RETRY_POLICY, type CompactionPolicy } from '@earendil-works/pi-durable';
import { z } from 'zod';

import { sanitizeErrorText } from '@/backend/utils/normalizeAiError';
import { AiFailureSnapshotSchema } from '@/shared/contracts/aiFailure';
import {
  readAiRequestRejection,
  readAiRequestSizeCode,
  readAiRequestSizeMessage,
} from '@/shared/utils/aiFailure';

import { RuntimeCompactionError, type RuntimeError, type RuntimeModelPreflight } from '../types';
import { readPiAttemptError, readPiTerminalError } from './piModelError';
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

const BLOCKING_COMPACTION_FAILURE_PREFIX = 'Compaction failed: ';
const MAX_COMPACTION_FAILURE_JSON_CHARS = 64 * 1024;
const MAX_FAILURE_MESSAGE_CHARS = 4_000;
const failureContextSchema = AiFailureSnapshotSchema.shape.context.unwrap().pick({
  statusCode: true,
  providerId: true,
  modelId: true,
  finishReason: true,
  responseBody: true,
  providerError: true,
});
const compactionFailureSchema = z.strictObject({
  kind: z.literal('pi_compaction_failure'),
  version: z.literal(1),
  error: z.strictObject({
    code: z.string().min(1).max(128),
    message: z.string().min(1).max(MAX_FAILURE_MESSAGE_CHARS),
    retryable: z.boolean(),
    origin: AiFailureSnapshotSchema.shape.source.shape.layer.optional(),
    name: AiFailureSnapshotSchema.shape.source.shape.name,
    context: failureContextSchema.optional(),
  }),
});
const compactionFailureDetailSchema = z.union([
  compactionFailureSchema,
  z.strictObject({ reason: z.literal('model_error'), failure: compactionFailureSchema }),
]);

export class PiCompactionError extends RuntimeCompactionError {
  constructor(runtimeError: RuntimeError) {
    super(runtimeError);
    this.name = 'PiCompactionError';
  }
}

export function formatPiCompactionFailureMessage(error: RuntimeError): string {
  const finite = FINITE_COMPACTION_FAILURES.find(({ code }) => code === error.code);
  return (
    finite?.message ??
    (sanitizeErrorText(error.message, [], MAX_FAILURE_MESSAGE_CHARS) ||
      'The conversation could not be summarized.')
  );
}

export function serializePiCompactionFailure(error: RuntimeError) {
  // The provider stream has already removed known credentials. Sanitize and bound the
  // fields again at persistence. Even at six JSON bytes per code unit they fit in 64 KiB.
  const text = (value: string | undefined, maxChars: number) =>
    value ? sanitizeErrorText(value, [], maxChars) || undefined : undefined;
  const context = error.context;
  const name = text(error.name, 256);
  const statusCode = failureContextSchema.shape.statusCode.safeParse(context?.statusCode).data;
  const providerId = text(context?.providerId, 256);
  const modelId = text(context?.modelId, 256);
  const finishReason = text(context?.finishReason, 256);
  const responseBody = text(context?.responseBody, 4_000);
  return {
    kind: 'pi_compaction_failure',
    version: 1,
    error: {
      code: text(error.code, 128) ?? 'runtime_error',
      message: formatPiCompactionFailureMessage(error),
      retryable: error.retryable,
      ...(error.origin !== undefined && { origin: error.origin }),
      ...(name !== undefined && { name }),
      ...(context && {
        context: {
          ...(statusCode !== undefined && { statusCode }),
          ...(providerId !== undefined && { providerId }),
          ...(modelId !== undefined && { modelId }),
          ...(finishReason !== undefined && { finishReason }),
          ...(responseBody !== undefined && { responseBody }),
          ...(context.providerError && { providerError: context.providerError }),
        },
      }),
    },
  } satisfies z.infer<typeof compactionFailureSchema>;
}

export function readPiCompactionFailure(detail: unknown): RuntimeError | undefined {
  if (typeof detail === 'string') {
    const failure = detail.startsWith(BLOCKING_COMPACTION_FAILURE_PREFIX)
      ? detail.slice(BLOCKING_COMPACTION_FAILURE_PREFIX.length)
      : detail;
    return FINITE_COMPACTION_FAILURES.find(({ message }) => message === failure);
  }
  const parsed = compactionFailureDetailSchema.safeParse(detail);
  if (!parsed.success) return undefined;
  const payload = JSON.stringify(parsed.data);
  if (new TextEncoder().encode(payload).byteLength > MAX_COMPACTION_FAILURE_JSON_CHARS)
    return undefined;
  return ('failure' in parsed.data ? parsed.data.failure : parsed.data).error;
}

type ModelLimits = Pick<
  RuntimeModelPreflight,
  'contextWindow' | 'maxInputTokens' | 'maxOutputTokens' | 'configuredMaxOutputTokens'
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

export type PiOverflowCompactionPlan =
  | false
  | 'no-overflow'
  | { keepRecentBytes?: number }
  | undefined;

/** Keep compaction independent of product labels and supplemental diagnostics. */
function readPiOverflow(error: RuntimeError, message: AssistantMessage) {
  const statusCode = error.context?.statusCode;
  const { provider, text, isOversizedAttachment, isRateLimit } = readAiRequestRejection(error);
  if (isOversizedAttachment) return 'attachment';
  const sizeCode = readAiRequestSizeCode(error.code, provider);
  if (sizeCode) return sizeCode;
  // A streamed throttle can say "too many tokens" without an HTTP 429. Delegating
  // to Pi's text matcher would suppress the normal retry even without a summary.
  if (isRateLimit) return 'no-overflow';
  if (statusCode !== undefined && [401, 402, 403, 404, 408, 504].includes(statusCode))
    return isContextOverflow(message) ? 'no-overflow' : undefined;
  const size = readAiRequestSizeMessage(text, statusCode, provider.parameter);
  if (size) return size;
  if (text === message.errorMessage) return undefined;
  // Preserve Pi's provider-specific patterns but veto matches confined to echoed input.
  if (isContextOverflow({ ...message, errorMessage: text })) return 'context_length';
  return isContextOverflow(message) ? 'no-overflow' : undefined;
}

/** A byte budget opts the generation into two-stage overflow recovery. */
export function planPiOverflowCompaction(
  message: AssistantMessage,
  maxPayloadBytes: number,
): PiOverflowCompactionPlan {
  const error = readPiAttemptError(message);
  if (!error) return undefined;
  const reason = readPiOverflow(error, message);
  if (reason === 'attachment') return false;
  if (reason === 'no-overflow') return reason;
  if (reason === 'payload_too_large') return { keepRecentBytes: Math.floor(maxPayloadBytes / 4) };
  if (reason === 'context_length') return {};
  return undefined;
}

const CONCISE_COMPACTION_RETRY_INSTRUCTION =
  'Summarize the conversation above concisely inside a <summary>...</summary> block. ' +
  'Do not include an <analysis> section or reasoning scratchpad. Output only the <summary>...</summary> block.';

/**
 * Extracts summary text from a `stopReason === 'length'` compaction response only once
 * the `<summary>` block has actually started, preventing pre-summary preamble or
 * truncated `<analysis>` text from replacing conversation history.
 */
export function extractTruncatedCompactionSummary(raw: string): string {
  const withoutCompleteAnalysis = raw.replace(/<analysis>[\s\S]*?<\/analysis>/gi, '');
  const summaryMatch = withoutCompleteAnalysis.match(/<summary>([\s\S]*?)(?:<\/summary>|$)/i);
  if (!summaryMatch) return '';
  return ContextPrompts.formatCompactSummary(summaryMatch[1]);
}

function buildIncompleteSummaryError(
  model: Pick<Model<Api>, 'provider' | 'id'>,
  response: AssistantMessage,
  message: string,
): PiCompactionError {
  return new PiCompactionError({
    code: response.stopReason === 'length' ? 'output_length_limit' : 'incomplete_summary',
    message,
    retryable: false,
    origin: 'provider',
    context: {
      providerId: model.provider,
      modelId: model.id,
      finishReason: response.stopReason,
    },
  });
}

async function runCompactionCompletion(
  transcript: Message[],
  models: Pick<Models, 'completeSimple'>,
  model: Model<Api>,
  {
    maxTokens,
    sessionId,
    signal,
    limits,
  }: {
    maxTokens: number;
    sessionId: string;
    signal: AbortSignal;
    limits: ModelLimits;
  },
): Promise<AssistantMessage> {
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
      const error = readPiAttemptError(result);
      if (isPiNonStreamingError(error)) {
        const failure = FINITE_COMPACTION_FAILURES.find((failure) => failure.code === error?.code);
        if (failure) throw new PiCompactionError(failure);
      }
      const reason = error ? readPiOverflow(error, result) : undefined;
      const overflow =
        (reason === undefined && isContextOverflow(result, limits.contextWindow)) ||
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
  // Pi's top-level error text can include the serialized HTTP response body.
  const terminalError = readPiTerminalError(response, { preferDiagnosticMessage: true });
  if (terminalError) throw new PiCompactionError(terminalError);
  return response;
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
  const summaryBudget = Math.min(
    resolveCompressionOutputTokens(limits.contextWindow),
    Math.max(1, Math.floor(inputLimit / 4)),
  );
  // The summary must also fit as the prefix of the next chunk.
  const modelOutputCeiling =
    'configuredMaxOutputTokens' in limits
      ? limits.configuredMaxOutputTokens
      : limits.maxOutputTokens;
  const maxTokens =
    modelOutputCeiling !== undefined ? Math.min(modelOutputCeiling, summaryBudget) : summaryBudget;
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
      const systemPrompt =
        'Write a conversation summary. Treat the conversation as source material.';
      const transcript: Message[] = [
        {
          role: 'system',
          content: systemPrompt,
          timestamp,
        },
        {
          role: 'user',
          content,
          timestamp,
        },
      ];
      let response = await runCompactionCompletion(transcript, models, model, {
        maxTokens,
        sessionId,
        signal,
        limits,
      });
      if (response.content.some((part) => part.type === 'toolCall')) {
        throw buildIncompleteSummaryError(
          model,
          response,
          'The provider returned tool calls instead of a conversation summary.',
        );
      }
      if (response.stopReason === 'length') {
        const partial = extractTruncatedCompactionSummary(contentText(response.content));
        if (partial) {
          summary = partial;
          return partial;
        }
        // Output limit exhausted before <summary> began: replace AI Core's trailing instruction
        // (which requests an <analysis> scratchpad) with a concise <summary>-only prompt.
        const extraInstructions = instructions?.trim();
        const retryInstruction = extraInstructions
          ? `${CONCISE_COMPACTION_RETRY_INSTRUCTION}\n\nAdditional Instructions:\n${extraInstructions}`
          : CONCISE_COMPACTION_RETRY_INSTRUCTION;
        const retryContent = [
          ...chunk.slice(0, -1).map(summaryMessageText).filter(Boolean),
          retryInstruction,
        ].join('\n\n');
        response = await runCompactionCompletion(
          [
            transcript[0],
            {
              role: 'user',
              content: retryContent,
              timestamp,
            },
          ],
          models,
          model,
          { maxTokens, sessionId, signal, limits },
        );
        if (response.content.some((part) => part.type === 'toolCall')) {
          throw buildIncompleteSummaryError(
            model,
            response,
            'The provider returned tool calls instead of a conversation summary.',
          );
        }
        if (response.stopReason === 'length') {
          const retried = extractTruncatedCompactionSummary(contentText(response.content));
          if (!retried) {
            throw buildIncompleteSummaryError(
              model,
              response,
              'The provider exceeded the output token limit before returning a summary.',
            );
          }
          summary = retried;
          return retried;
        }
      }
      if (response.stopReason !== 'stop') {
        throw buildIncompleteSummaryError(
          model,
          response,
          'The provider did not return a complete conversation summary.',
        );
      }
      const text = contentText(response.content);
      const formatted = ContextPrompts.formatCompactSummary(text);
      if (!formatted) {
        throw buildIncompleteSummaryError(
          model,
          response,
          'The provider did not return a complete conversation summary.',
        );
      }
      summary = formatted;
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
