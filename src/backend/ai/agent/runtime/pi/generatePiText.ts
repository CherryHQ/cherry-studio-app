import { normalizeContext } from '@earendil-works/pi-ai/utils/transcript';

import { normalizeAiError } from '@/backend/ai/normalizeAiError';
import { raceAbort } from '@/backend/utils/raceAbort';
import { ProviderAccountError } from '@/shared/contracts/providerAccounts';
import { loggerService } from '@/shared/core/logger/LoggerService';

import type { RuntimeTextGenerator } from '../types';
import { measuredStream } from './piDurableModels';
import { protectPiDurableStream } from './piDurableStream';
import {
  piModelErrorAttributes,
  piModelTerminalErrorAttributes,
  type PiModelFailureStage,
} from './piModelDiagnostics';
import type { PiRuntimeDependencies } from './piModelTypes';
import { positiveTokenCount } from './piOutputReservation';
import { emptyAssistantMessage } from './piStreamEvents';

const logger = loggerService.withContext('PiTextGeneration');

/** Reuse the bound provider's auth and transport without opening a conversation or model loop. */
export async function generatePiText(
  dependencies: PiRuntimeDependencies,
  request: Parameters<RuntimeTextGenerator['generateText']>[0],
  {
    signal: callerSignal,
    onText,
    onChunk,
    onUsage,
  }: Parameters<RuntimeTextGenerator['generateText']>[1] = {},
): ReturnType<RuntimeTextGenerator['generateText']> {
  const controller = new AbortController();
  const signal = callerSignal
    ? AbortSignal.any([callerSignal, controller.signal])
    : controller.signal;
  const requestId = globalThis.crypto.randomUUID();
  const startedAt = Date.now();
  let secrets: readonly string[] = [];
  let failureStage: PiModelFailureStage = 'model_resolution';
  try {
    signal.throwIfAborted();
    const resolved = await raceAbort(
      dependencies.resolveModel(
        request.model,
        request.options,
        requestId,
        undefined,
        signal,
        'general',
      ),
      signal,
    );
    secrets = resolved.redactionValues;
    failureStage = 'stream';
    const effort = request.options.reasoningEffort;
    const reasoning =
      !resolved.model.reasoning || effort === 'none' || effort === 'off'
        ? undefined
        : effort === undefined || effort === 'default' || effort === 'auto'
          ? resolved.defaultThinkingLevel === 'off'
            ? undefined
            : resolved.defaultThinkingLevel
          : effort;
    const requestedMaxTokens = positiveTokenCount(request.options.maxOutputTokens);
    const now = Date.now();
    const contextMessages = request.messages?.length
      ? request.messages.map((message, index) => {
          const timestamp = now + index;
          if (message.role === 'assistant') {
            return {
              ...emptyAssistantMessage(resolved.model),
              content: [{ type: 'text' as const, text: message.content }],
              timestamp,
            };
          }
          if (message.role === 'user' && message.images?.length) {
            if (!resolved.model.input.includes('image'))
              throw new Error('The selected model does not support images.');
            return {
              role: 'user' as const,
              content: [
                ...(message.content ? [{ type: 'text' as const, text: message.content }] : []),
                ...message.images.map((image) => ({ type: 'image' as const, ...image })),
              ],
              timestamp,
            };
          }
          return { role: message.role, content: message.content, timestamp };
        })
      : [
          { role: 'system' as const, content: request.instructions, timestamp: now },
          { role: 'user' as const, content: request.text, timestamp: now + 1 },
        ];
    const source = await raceAbort(
      resolved.streamFn(
        resolved.model,
        normalizeContext({
          messages: contextMessages,
        }),
        {
          signal,
          sessionId: requestId,
          reasoning,
          ...(requestedMaxTokens !== undefined ? { maxTokens: requestedMaxTokens } : {}),
          temperature: request.options.temperature,
        },
      ),
      signal,
    );
    let text = '';
    let reasoningText = '';
    const events = measuredStream(
      protectPiDurableStream(source, resolved.model, secrets, signal),
      startedAt,
      async (usage, metrics) => {
        await onUsage?.({
          requestId,
          context: resolved.usageContext,
          usage,
          completedAt: Date.now(),
          metrics,
        });
      },
    );
    for await (const event of events) {
      signal.throwIfAborted();
      if (event.type === 'text_delta' && resolved.shouldStream !== false) {
        text += event.delta;
        onText?.(text);
        if (event.delta) onChunk?.({ delta: event.delta });
      } else if (event.type === 'thinking_delta' && resolved.shouldStream !== false) {
        reasoningText += event.delta;
        if (event.delta) onChunk?.({ reasoningDelta: event.delta });
      }
      signal.throwIfAborted();
      if (event.type !== 'done' && event.type !== 'error') continue;
      const message = event.type === 'done' ? event.message : event.error;
      const content = message.content
        .filter((part) => part.type === 'text')
        .map((part) => part.text)
        .join('');
      const thinking = message.content
        .filter((part) => part.type === 'thinking')
        .map((part) => part.thinking)
        .join('');
      if (
        event.type === 'done' &&
        thinking &&
        (resolved.shouldStream === false || !reasoningText)
      ) {
        reasoningText = thinking;
        onChunk?.({ reasoningDelta: thinking });
      }
      if (resolved.shouldStream === false ? event.type === 'done' : content !== text) {
        const previous = text;
        text = content;
        onText?.(text);
        if (event.type === 'done') {
          const suffix = content.startsWith(previous) ? content.slice(previous.length) : content;
          if (suffix) onChunk?.({ delta: suffix });
        }
      }
      signal.throwIfAborted();
      if (event.type === 'error') {
        const facts = piModelTerminalErrorAttributes(message);
        throw Object.assign(
          new Error(message.errorMessage ?? 'The model failed to generate text.'),
          {
            code: facts['error.code'],
            statusCode: facts['http.status_code'],
            retryable: facts['error.retryable'],
            finishReason: message.stopReason,
          },
        );
      }
      return { finishReason: event.reason, text };
    }
    throw new Error('The model stream ended without a completion event.');
  } catch (error) {
    signal.throwIfAborted();
    const failure = normalizeAiError(error, secrets, request.model);
    logger.warn('Text generation failed', {
      requestId,
      providerId: request.model.providerId,
      modelId: request.model.modelId,
      ...(error instanceof ProviderAccountError ? { error } : {}),
      ...piModelErrorAttributes(
        error instanceof ProviderAccountError ? error : failure,
        failureStage,
      ),
    });
    // oxlint-disable-next-line preserve-caught-error -- Raw provider errors can contain OAuth tokens.
    throw new Error(failure.message, { cause: failure });
  } finally {
    controller.abort();
  }
}
