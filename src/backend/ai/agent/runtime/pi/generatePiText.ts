import type { Api, AssistantMessageEvent, Model } from '@earendil-works/pi-ai';
import { isRetryableAssistantError } from '@earendil-works/pi-ai/utils/retry';
import { normalizeContext } from '@earendil-works/pi-ai/utils/transcript';

import { normalizeAiError, readAiErrorMetadata } from '@/backend/utils/normalizeAiError';
import { raceAbort } from '@/backend/utils/raceAbort';
import {
  CLOUD_AUTO_MODEL_ID,
  CLOUD_PROVIDER_ID,
  type CloudAutoPolicyPort,
} from '@/shared/contracts/cloud';
import { ProviderAccountError } from '@/shared/contracts/providerAccounts';
import { loggerService } from '@/shared/core/logger/LoggerService';
import { diagnosticErrorCode } from '@/shared/utils/diagnosticIdentifier';

import type { RuntimeModel, RuntimeTextGenerator } from '../types';
import { createPiAutoTextStream } from './piAutoText';
import { measuredStream } from './piDurableModels';
import { protectPiDurableStream } from './piDurableStream';
import { piModelErrorAttributes, type PiModelFailureStage } from './piModelDiagnostics';
import { readPiTerminalError } from './piModelError';
import type { PiModelResolution, PiRuntimeDependencies } from './piModelTypes';
import { positiveTokenCount } from './piOutputReservation';
import { emptyAssistantMessage } from './piStreamEvents';

const logger = loggerService.withContext('PiTextGeneration');

function resolveReasoningLevel(
  resolved: PiModelResolution,
  effort: Parameters<RuntimeTextGenerator['generateText']>[0]['options']['reasoningEffort'],
) {
  return !resolved.model.reasoning || effort === 'none' || effort === 'off'
    ? undefined
    : effort === undefined || effort === 'default' || effort === 'auto'
      ? resolved.defaultThinkingLevel === 'off'
        ? undefined
        : resolved.defaultThinkingLevel
      : effort;
}

function buildGeneratePiContext(
  request: Parameters<RuntimeTextGenerator['generateText']>[0],
  model: Model<Api>,
) {
  const now = Date.now();
  const contextMessages = request.messages?.length
    ? request.messages.map((message, index) => {
        const timestamp = now + index;
        if (message.role === 'assistant') {
          return {
            ...emptyAssistantMessage(model),
            content: [{ type: 'text' as const, text: message.content }],
            timestamp,
          };
        }
        if (message.role === 'user' && message.images?.length) {
          if (!model.input.includes('image'))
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
  return normalizeContext({ messages: contextMessages });
}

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
  cloud?: CloudAutoPolicyPort,
): ReturnType<RuntimeTextGenerator['generateText']> {
  const controller = new AbortController();
  const signal = callerSignal
    ? AbortSignal.any([callerSignal, controller.signal])
    : controller.signal;
  const requestId = globalThis.crypto.randomUUID();
  const startedAt = Date.now();
  let secrets: readonly string[] = [];
  let failureStage: PiModelFailureStage = 'model_resolution';
  let activeModel: RuntimeModel = request.model;
  try {
    signal.throwIfAborted();
    const isAuto =
      request.model.providerId === CLOUD_PROVIDER_ID &&
      request.model.modelId === CLOUD_AUTO_MODEL_ID;

    let activeResolution: PiModelResolution | undefined;
    let events: AsyncIterable<AssistantMessageEvent>;

    if (isAuto) {
      events = await createPiAutoTextStream({
        dependencies,
        cloud,
        request,
        requestId,
        signal,
        buildContext: (model) => buildGeneratePiContext(request, model),
        resolveReasoningLevel: (resolved) =>
          resolveReasoningLevel(resolved, request.options.reasoningEffort),
        onSecrets: (values) => {
          secrets = [...new Set([...secrets, ...values])];
        },
        onModelChange: (model) => {
          activeModel = model;
        },
        onLocked: (model, resolved) => {
          activeResolution = resolved;
          activeModel = model;
        },
        onUsage,
      });
      failureStage = 'stream';
    } else {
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
      activeResolution = resolved;
      secrets = resolved.redactionValues;
      failureStage = 'stream';
      const requestedMaxTokens = positiveTokenCount(request.options.maxOutputTokens);
      const source = await raceAbort(
        resolved.streamFn(resolved.model, buildGeneratePiContext(request, resolved.model), {
          signal,
          sessionId: requestId,
          reasoning: resolveReasoningLevel(resolved, request.options.reasoningEffort),
          ...(requestedMaxTokens !== undefined ? { maxTokens: requestedMaxTokens } : {}),
          temperature: request.options.temperature,
        }),
        signal,
      );
      events = measuredStream(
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
    }

    let text = '';
    let reasoningText = '';
    for await (const event of events) {
      signal.throwIfAborted();
      const shouldStream = activeResolution?.shouldStream !== false;
      if (event.type === 'text_delta' && shouldStream) {
        text += event.delta;
        onText?.(text);
        if (event.delta) onChunk?.({ delta: event.delta });
      } else if (event.type === 'thinking_delta' && shouldStream) {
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
      if (event.type === 'done' && thinking && (!shouldStream || !reasoningText)) {
        reasoningText = thinking;
        onChunk?.({ reasoningDelta: thinking });
      }
      if (shouldStream === false ? event.type === 'done' : content !== text) {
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
        const terminal = readPiTerminalError(message);
        // Project the terminal facts directly, without putting the response body in workflow logs.
        throw Object.assign(
          new Error(message.errorMessage ?? 'The model failed to generate text.'),
          readAiErrorMetadata(terminal, secrets),
          {
            code: diagnosticErrorCode(terminal?.code),
            retryable: isRetryableAssistantError(message),
            finishReason: message.stopReason,
          },
        );
      }
      return { finishReason: event.reason, text };
    }
    throw new Error('The model stream ended without a completion event.');
  } catch (error) {
    signal.throwIfAborted();
    const failure = normalizeAiError(error, secrets, activeModel);
    const diagnosticError = error instanceof ProviderAccountError ? error : failure;
    logger.warn('Text generation failed', {
      operation: 'pi.text_generation',
      requestId,
      providerId: activeModel.providerId,
      modelId: activeModel.modelId,
      error: diagnosticError,
      ...piModelErrorAttributes(diagnosticError, failureStage),
    });
    // oxlint-disable-next-line preserve-caught-error -- Raw provider errors can contain OAuth tokens.
    throw new Error(failure.message, { cause: failure });
  } finally {
    controller.abort();
  }
}
