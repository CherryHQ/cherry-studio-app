import type { Api, AssistantMessageEvent, Model } from '@earendil-works/pi-ai';
import { normalizeContext } from '@earendil-works/pi-ai/utils/transcript';

import { normalizeAiError } from '@/backend/ai/normalizeAiError';
import { raceAbort } from '@/backend/utils/raceAbort';
import {
  CLOUD_AUTO_MODEL_ID,
  CLOUD_PROVIDER_ID,
  type CloudAutoPolicyPort,
} from '@/shared/contracts/cloud';
import {
  buildAutoModelTurnPlan,
  cloudModelUseForAutoAction,
  estimateAutoTextTokens,
  mapReasoningEffortToAutoPreference,
} from '@/shared/contracts/cloudAutoRouter';
import { ProviderAccountError } from '@/shared/contracts/providerAccounts';
import { loggerService } from '@/shared/core/logger/LoggerService';

import type { RuntimeModel, RuntimeTextGenerator } from '../types';
import { createAutoModelFallbackStream } from './piAutoModelFallback';
import { measuredStream } from './piDurableModels';
import { protectPiDurableStream } from './piDurableStream';
import {
  piModelErrorAttributes,
  piModelTerminalErrorAttributes,
  type PiModelFailureStage,
} from './piModelDiagnostics';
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
      if (!cloud) {
        throw new Error('Cherry Cloud auto model policy is unavailable.');
      }
      if (cloud.refreshAutoPolicy) {
        await raceAbort(cloud.refreshAutoPolicy('if-stale'), signal);
      }
      const cloudState = cloud.getState();
      if (!cloudState.autoPolicy?.enabled) {
        throw new Error('Cherry Cloud auto model is currently unavailable.');
      }
      const actionKind = request.autoModelAction ?? 'quick_action';
      const cloudUse = cloudModelUseForAutoAction(actionKind);
      const sendsImages = Boolean(
        request.messages?.some((m) => m.role === 'user' && Boolean(m.images?.length)),
      );
      const estimatedInputTokens = request.messages?.length
        ? request.messages.reduce(
            (sum, m) =>
              sum +
              estimateAutoTextTokens(m.content) +
              (m.role === 'user' ? (m.images?.length ?? 0) * 512 : 0),
            0,
          )
        : estimateAutoTextTokens(request.instructions) + estimateAutoTextTokens(request.text);
      const plan = buildAutoModelTurnPlan({
        policy: cloudState.autoPolicy,
        cloudState,
        identityKey: cloud.getAutoIdentityKey?.() ?? 'guest',
        requirements: {
          actionKind,
          estimatedInputTokens,
          ...(request.options.maxOutputTokens !== undefined
            ? { maxOutputTokens: request.options.maxOutputTokens }
            : {}),
          sendsImages,
          sendsFiles: false,
          hasTools: false,
          reasoningPreference: mapReasoningEffortToAutoPreference(request.options.reasoningEffort),
        },
      });
      if (plan.attempts.length === 0) {
        throw new Error('No Cherry Cloud auto model candidate satisfies the requirements.');
      }
      const firstAttempt = plan.attempts[0]!;
      const placeholderModel = {
        api: 'openai-completions',
        id: CLOUD_AUTO_MODEL_ID,
        name: plan.autoDisplayName,
        provider: CLOUD_PROVIDER_ID,
        baseUrl: '',
        reasoning: false,
        input: ['text'],
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
        contextWindow: firstAttempt.contextWindow,
        maxTokens: firstAttempt.maxOutputTokens,
      } satisfies Model<Api>;

      failureStage = 'stream';
      const requestedMaxTokens = positiveTokenCount(request.options.maxOutputTokens);
      events = createAutoModelFallbackStream({
        plan,
        placeholderModel,
        signal,
        account: cloudState.account,
        startAttempt: async (attempt, attemptSignal) => {
          const candidateModel: RuntimeModel = {
            providerId: CLOUD_PROVIDER_ID,
            modelId: attempt.modelId,
          };
          const resolved = await raceAbort(
            dependencies.resolveModel(
              candidateModel,
              request.options,
              requestId,
              undefined,
              attemptSignal,
              cloudUse,
            ),
            attemptSignal,
          );
          secrets = [...new Set([...secrets, ...resolved.redactionValues])];
          activeModel = candidateModel;
          const startedAt = Date.now();
          const stream = await raceAbort(
            resolved.streamFn(resolved.model, buildGeneratePiContext(request, resolved.model), {
              signal: attemptSignal,
              sessionId: requestId,
              reasoning: resolveReasoningLevel(resolved, request.options.reasoningEffort),
              ...(requestedMaxTokens !== undefined ? { maxTokens: requestedMaxTokens } : {}),
              temperature: request.options.temperature,
            }),
            attemptSignal,
          );
          return {
            resolution: resolved,
            startedAt,
            stream: protectPiDurableStream(
              stream,
              resolved.model,
              resolved.redactionValues,
              attemptSignal,
            ),
          };
        },
        callbacks: {
          onModelUnavailable: () => {
            void cloud.refreshAutoPolicy?.('manual').catch(() => {});
          },
          onLocked: (attempt, resolved) => {
            activeResolution = resolved;
            activeModel = { providerId: CLOUD_PROVIDER_ID, modelId: attempt.modelId };
          },
          onUsage: async (_attempt, resolved, usage, metrics) => {
            await onUsage?.({
              requestId,
              context: resolved.usageContext,
              usage,
              completedAt: Date.now(),
              metrics,
            });
          },
        },
      });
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
    const failure = normalizeAiError(error, secrets, activeModel);
    logger.warn('Text generation failed', {
      requestId,
      providerId: activeModel.providerId,
      modelId: activeModel.modelId,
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
