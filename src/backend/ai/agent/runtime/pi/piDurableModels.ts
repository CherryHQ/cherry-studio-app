import { newCitePrefix } from '@cherrystudio/ai-runtime/utils';
import type {
  Api,
  AssistantMessage,
  AssistantMessageEvent,
  ClientIdentity,
  JsonObject,
  Model,
  SimpleStreamOptions,
  TranscriptContext,
} from '@earendil-works/pi-ai';
import { lazyStream } from '@earendil-works/pi-ai/api/lazy';
import { createModels, createProvider } from '@earendil-works/pi-ai/models';
import { getCurrentTools } from '@earendil-works/pi-ai/utils/transcript';
import type { CompactionPolicy } from '@earendil-works/pi-durable';

import { defaultAppHeaders } from '@/backend/utils/defaultAppHeaders';
import {
  CLOUD_AUTO_MODEL_ID,
  CLOUD_PROVIDER_ID,
  type CloudAccount,
} from '@/shared/contracts/cloud';
import {
  mapReasoningEffortToAutoPreference,
  type AutoModelTurnRequirements,
  type AutoModelAttempt,
  type AutoModelTurnPlan,
} from '@/shared/contracts/cloudAutoRouter';
import { readKnownAiFinishReason } from '@/shared/utils/aiFailure';

import type { TraceSpan } from '../../../observability';
import type { RuntimeModel, RuntimeOptions, RuntimeUsageReport } from '../types';
import { estimatePiContextUsage, projectPiReasoningHistory } from './modelMessages';
import { createAutoModelFallbackStream } from './piAutoModelFallback';
import { resolvePiCompactionPolicy } from './piCompaction';
import { imageModelStream } from './piDurableImageModel';
import { withPiContinuationUsage } from './piDurableProjection';
import { piDurableSetupError, protectPiDurableStream } from './piDurableStream';
import {
  piModelErrorAttributes,
  piModelRequestAttributes,
  piModelTerminalErrorAttributes,
  type PiModelFailureStage,
} from './piModelDiagnostics';
import type {
  PiModelResolution,
  PiRuntimeDependencies,
  PiStreamPayloadBudget,
} from './piModelTypes';
import { positiveTokenCount, resolvePiOutputPolicy } from './piOutputReservation';
import {
  hasResponseContent,
  measuredStream,
  providerErrorEvent,
  terminalAutoError,
} from './piStreamEvents';
import { applyPiWebReplay, PiWebResponse } from './PiWebResponse';
import {
  isPiNativeWebActivity,
  applyPiWebTools,
  PI_WEB_FAILURE_GROUP,
  type PiWebToolRoutes,
} from './piWebTools';

export { measuredStream } from './piStreamEvents';

/** Options are resolved per invocation, including compaction and recovered requests. */
type PiRequestConfiguration = (
  providerSessionId: string | undefined,
  signal: AbortSignal | undefined,
) => Promise<RuntimeOptions>;

/** Every Harness, including provider checks, identifies its model requests as Cherry. */
export function cherryClientIdentity(): ClientIdentity {
  return {
    userAgent: { custom: defaultAppHeaders()['User-Agent']! },
    attribution: { name: 'CherryStudioMobile', url: 'https://cherry-ai.com' },
  };
}

/** Keep Cherry identities in stored model references; materialize credentials only when sending. */
export function createPiDurableModels(
  dependencies: PiRuntimeDependencies,
  configuration: PiRequestConfiguration,
  captureUsage?: (
    providerSessionId: string | undefined,
    signal: AbortSignal | undefined,
  ) => Promise<(report: RuntimeUsageReport) => Promise<void>>,
  traceRequest?: (
    providerSessionId: string | undefined,
    signal: AbortSignal | undefined,
  ) => Promise<TraceSpan | undefined>,
  /** Routes of a conversation request that may still use the web; absent for every other call. */
  webRoutes?: (signal: AbortSignal | undefined) => PiWebToolRoutes | undefined,
  /** Optional serialized request payload guard that triggers auto-compaction before sending. */
  maxPayloadBytes?: number,
  /** Optional per-request image payload fitting & wire byte observer. */
  payloadBudget?: (signal: AbortSignal | undefined) => PiStreamPayloadBudget | undefined,
  /** Resolves per-turn Auto model routing plans when the virtual `auto` model is active. */
  autoRouting?: (
    providerSessionId: string | undefined,
    signal: AbortSignal | undefined,
    requirements: AutoModelTurnRequirements,
  ) => Promise<{
    plan?: AutoModelTurnPlan;
    lockedModelId?: string;
    assertIdentity?: () => void;
    account?: CloudAccount | null;
    onSwitching?: (displayName: string, modelId: string) => void;
    onLocked?: (attempt: AutoModelAttempt) => void;
    onModelUnavailable?: () => void;
  }>,
) {
  const models = createModels({
    authContext: { env: async () => undefined, fileExists: async () => false },
  });
  const providers = new Map<string, Map<string, Model<Api>>>();
  const compactionOverrides: Record<string, Partial<CompactionPolicy>> = {};

  async function registerModel(
    reference: RuntimeModel,
    kind: 'language' | 'image' = 'language',
  ): Promise<void> {
    const preflight =
      kind === 'image'
        ? {
            // The local scheduling adapter consumes no provider context and creates no summary requests.
            contextWindow: Number.MAX_SAFE_INTEGER,
            maxInputTokens: Number.MAX_SAFE_INTEGER,
            maxOutputTokens: 1,
            inputModalities: ['text'] as const,
          }
        : await dependencies.preflightModel(reference);
    const contextWindow = Math.min(preflight.contextWindow, preflight.maxInputTokens);
    if (!Number.isFinite(contextWindow) || contextWindow <= 0)
      throw new Error('The selected model has no usable input context.');
    const registered = providers.get(reference.providerId) ?? new Map<string, Model<Api>>();
    registered.set(piDurableModelKey(reference, kind), {
      api: kind === 'image' ? 'cherry-image' : 'cherry',
      provider: reference.providerId,
      id: piDurableModelKey(reference, kind),
      name: reference.modelId,
      baseUrl: '',
      // Pi has a single context window. Treat an independent input cap conservatively as that
      // window so its own compaction leaves output headroom below either configured limit.
      contextWindow,
      maxTokens: preflight.maxOutputTokens,
      input: [...preflight.inputModalities],
      reasoning: kind !== 'image',
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    });
    providers.set(reference.providerId, registered);
    compactionOverrides[`${reference.providerId}/${piDurableModelKey(reference, kind)}`] =
      kind === 'image' ? { enabled: false } : resolvePiCompactionPolicy(preflight);

    const streamSimple = (
      model: Model<Api>,
      context: TranscriptContext,
      options?: SimpleStreamOptions,
    ) =>
      lazyStream(model, async () => {
        const isAuto = model.provider === CLOUD_PROVIDER_ID && model.id === CLOUD_AUTO_MODEL_ID;
        let secrets: readonly string[] = [];
        let trace: TraceSpan | undefined;
        let failureStage: PiModelFailureStage = 'configuration';
        try {
          // Include configuration/permission failures before a provider stream exists.
          if (model.api !== 'cherry-image') {
            trace = await traceRequest?.(options?.sessionId, options?.signal);
            trace?.setAttributes({
              'gen_ai.request.model': model.id,
              'gen_ai.provider.id': model.provider,
            });
          }
          const selected = await configuration(options?.sessionId, options?.signal);
          if (model.api === 'cherry-image') return imageModelStream(model, context);
          const reportUsage = await captureUsage?.(options?.sessionId, options?.signal);
          options?.signal?.throwIfAborted();
          const callerMaxTokens = positiveTokenCount(options?.maxTokens);
          const selectedMaxTokens = positiveTokenCount(selected.maxOutputTokens);
          const requestedMaxTokens =
            callerMaxTokens === undefined
              ? selectedMaxTokens
              : selectedMaxTokens === undefined
                ? callerMaxTokens
                : Math.min(callerMaxTokens, selectedMaxTokens);
          const recordUsage = async (
            resolved: PiModelResolution,
            usage: RuntimeUsageReport['usage'],
            metrics: RuntimeUsageReport['metrics'],
          ) => {
            if (!reportUsage) return;
            const requestId = globalThis.crypto.randomUUID();
            if (isAuto) trace?.setAttributes({ 'cherry.usage.request_id': requestId });
            await reportUsage({
              requestId,
              usage,
              context: resolved.usageContext,
              completedAt: Date.now(),
              metrics,
            });
          };
          const buildCandidateStream = async (
            resolved: PiModelResolution,
            candidateModelId: string,
            attemptSignal: AbortSignal | undefined,
            measurePerStepUsage: boolean,
            onNativeWebActivity?: () => void,
          ) => {
            const requestContext = projectPiReasoningHistory(
              context,
              resolved.model,
              candidateModelId,
            );
            trace?.setAttributes({
              'gen_ai.request.model': resolved.model.id,
              'gen_ai.provider.id': resolved.model.provider,
              'gen_ai.provider.api': resolved.model.api,
            });
            secrets = resolved.redactionValues;
            attemptSignal?.throwIfAborted();
            const effort = selected.reasoningEffort;
            const thinking =
              !resolved.model.reasoning || effort === 'none' || effort === 'off'
                ? 'off'
                : effort === undefined || effort === 'default' || effort === 'auto'
                  ? resolved.defaultThinkingLevel
                  : effort;
            const onPayload = options?.onPayload;
            // The stored route is intersected with the credentials this request actually resolved.
            const configured = webRoutes?.(options?.signal);
            const native = resolved.nativeWebTools;
            const nativeDrifted =
              configured?.nativeFailureGroup !== undefined &&
              (native?.failureGroup ?? PI_WEB_FAILURE_GROUP) !== configured.nativeFailureGroup;
            const routes: PiWebToolRoutes = nativeDrifted
              ? { search: 'none', fetch: 'none' }
              : {
                  search: configured?.search === 'server' && native?.search ? 'server' : 'none',
                  fetch: configured?.fetch === 'server' && native?.fetch ? 'server' : 'none',
                };
            const safetyDialect = resolved.deepseekSafetyCheck
              ? resolved.model.api === 'anthropic-messages'
                ? 'deepseek-messages'
                : resolved.model.api === 'openai-responses'
                  ? 'deepseek-responses'
                  : resolved.model.api === 'openai-completions'
                    ? 'deepseek-chat'
                    : undefined
              : undefined;
            const observationDialect = safetyDialect ?? native?.dialect;
            const web =
              observationDialect &&
              (routes.search === 'server' || routes.fetch === 'server' || safetyDialect)
                ? new PiWebResponse(
                    newCitePrefix(() => globalThis.crypto.randomUUID()),
                    observationDialect,
                    native?.failureGroup,
                  )
                : undefined;
            const createStream = async (continuedContent?: JsonObject[]) => {
              const outputPolicy = resolveDurableOutputPolicy(resolved, requestedMaxTokens);
              const maxTokens = outputPolicy.mode === 'limit' ? outputPolicy.maxTokens : undefined;
              trace?.setAttributes(
                piModelRequestAttributes(resolved, requestContext, outputPolicy),
              );
              const requestStartedAt = Date.now();
              const stream = await resolved.streamFn(resolved.model, requestContext, {
                ...options,
                signal: attemptSignal,
                trace,
                maxPayloadBytes,
                payloadBudget: payloadBudget?.(options?.signal),
                onPayload: async (payload: unknown, wire: Model<Api>) => {
                  // A credential retry sends the request again; its metadata starts over.
                  if (!continuedContent) web?.reset();
                  let sent = (await onPayload?.(payload, wire)) ?? payload;
                  if (resolved.deepseekSafetyCheck) {
                    const body = sent as Record<string, unknown>;
                    const tools = body.tools;
                    if (
                      !Array.isArray(tools) ||
                      tools.every(
                        (tool) =>
                          tool?.type === 'deepseek_web_search' ||
                          tool?.type === 'deepseek_read_url',
                      )
                    ) {
                      sent = { ...body, safety_check: { level: 'high' } };
                    }
                  }
                  // Replay follows routing: a deferred server tool returns only beside its definition.
                  const prepared = applyPiWebReplay(
                    applyPiWebTools(sent, native?.dialect, routes),
                    wire,
                    requestContext.messages,
                  );
                  return continuedContent
                    ? {
                        ...(prepared as { messages: unknown[] }),
                        messages: [
                          ...(prepared as { messages: unknown[] }).messages,
                          { role: 'assistant', content: continuedContent },
                        ],
                      }
                    : prepared;
                },
                ...(web || onNativeWebActivity
                  ? {
                      onProviderStreamEvent: async (event: unknown, wire: Model<Api>) => {
                        if (isPiNativeWebActivity(event)) onNativeWebActivity?.();
                        await options?.onProviderStreamEvent?.(event, wire);
                        web?.observe(event);
                      },
                    }
                  : {}),
                reasoning: thinking === 'off' ? undefined : thinking,
                temperature: selected.temperature ?? options?.temperature,
                outputPolicy,
                maxTokens,
              });
              const guarded = protectPiDurableStream(
                stream,
                resolved.model,
                secrets,
                attemptSignal,
              );
              const events = measurePerStepUsage
                ? measuredStream(guarded, requestStartedAt, (usage, metrics) =>
                    recordUsage(resolved, usage, metrics),
                  )
                : guarded;
              return { events, startedAt: requestStartedAt };
            };
            // Redaction rewrites diagnostic strings, so web facts join the message after it.
            const initial = await createStream();
            const events = webStream(
              initial.events,
              web,
              async (content) => {
                try {
                  return (await createStream(content)).events;
                } catch (error) {
                  return piDurableSetupError(
                    resolved.model,
                    error,
                    secrets,
                    attemptSignal?.aborted,
                  );
                }
              },
              resolved.shouldStream !== false,
              resolved.configuredContextWindow,
              attemptSignal,
            );
            return { stream: events, startedAt: initial.startedAt };
          };

          failureStage = 'model_resolution';
          if (isAuto) {
            if (!autoRouting) {
              throw new Error('Cherry Cloud auto model plan is unavailable.');
            }
            const auto = await autoRouting(options?.sessionId, options?.signal, {
              actionKind: 'agent',
              estimatedInputTokens: estimatePiContextUsage(context.messages).tokens,
              sendsImages: context.messages.some(
                (message) =>
                  Array.isArray(message.content) &&
                  message.content.some((part) => part.type === 'image'),
              ),
              sendsFiles: context.messages.some(
                (message) =>
                  Array.isArray(message.content) &&
                  message.content.some((part) => 'cherryProviderDocument' in part),
              ),
              hasTools: getCurrentTools(context.messages).length > 0,
              reasoningPreference: mapReasoningEffortToAutoPreference(selected.reasoningEffort),
              maxOutputTokens: requestedMaxTokens,
            });
            if (auto.lockedModelId) {
              const resolved = await dependencies.resolveModel(
                { providerId: CLOUD_PROVIDER_ID, modelId: auto.lockedModelId },
                selected,
                options?.sessionId ?? '',
                undefined,
                options?.signal,
              );
              failureStage = 'stream';
              auto.assertIdentity?.();
              const { stream } = await buildCandidateStream(
                resolved,
                auto.lockedModelId,
                options?.signal,
                true,
              );
              return tracedStream(terminalAutoStream(stream), trace, options?.signal);
            }
            if (auto.plan) {
              failureStage = 'stream';
              const fallbackStream = createAutoModelFallbackStream({
                plan: auto.plan,
                placeholderModel: model,
                signal: options?.signal,
                account: auto.account,
                callbacks: {
                  onSwitching: auto.onSwitching,
                  onLocked: (attempt) => auto.onLocked?.(attempt),
                  onUsage: (_attempt, resolved, usage, metrics) =>
                    recordUsage(resolved, usage, metrics),
                  onModelUnavailable: auto.onModelUnavailable,
                },
                startAttempt: async (attempt, attemptSignal, onNativeWebActivity) => {
                  auto.assertIdentity?.();
                  const resolved = await dependencies.resolveModel(
                    { providerId: CLOUD_PROVIDER_ID, modelId: attempt.modelId },
                    selected,
                    options?.sessionId ?? '',
                    undefined,
                    attemptSignal,
                  );
                  auto.assertIdentity?.();
                  const { stream, startedAt } = await buildCandidateStream(
                    resolved,
                    attempt.modelId,
                    attemptSignal,
                    false,
                    onNativeWebActivity,
                  );
                  return { resolution: resolved, stream, startedAt };
                },
              });
              return tracedStream(fallbackStream, trace, options?.signal);
            }
            throw new Error('Cherry Cloud auto model plan is unavailable.');
          }

          const resolved = await dependencies.resolveModel(
            { providerId: model.provider, modelId: model.id },
            selected,
            options?.sessionId ?? '',
            undefined,
            options?.signal,
          );
          failureStage = 'stream';
          const { stream: protectedStream } = await buildCandidateStream(
            resolved,
            model.id,
            options?.signal,
            true,
          );
          return tracedStream(protectedStream, trace, options?.signal);
        } catch (error) {
          trace?.end(
            options?.signal?.aborted ? 'cancelled' : 'error',
            options?.signal?.aborted ? undefined : piModelErrorAttributes(error, failureStage),
          );
          const failure = piDurableSetupError(model, error, secrets, options?.signal?.aborted);
          return isAuto ? terminalAutoStream(failure) : failure;
        }
      });

    models.setProvider(
      createProvider({
        id: reference.providerId,
        models: [...registered.values()],
        // Actual auth is resolved by the existing Cherry account/key adapter in the stream.
        auth: {
          apiKey: {
            name: 'Cherry-managed credentials',
            resolve: async () => ({ auth: {}, source: 'ambient' }),
          },
        },
        api: { stream: streamSimple, streamSimple },
      }),
    );
  }

  return {
    models,
    registerModel,
    compactionOverrides,
    getModel: (reference: RuntimeModel, kind: 'language' | 'image' = 'language') =>
      models.getModel(reference.providerId, piDurableModelKey(reference, kind)),
  };
}

export function piDurableModelKey(reference: RuntimeModel, kind: 'language' | 'image') {
  return kind === 'image' ? `cherry:image:${reference.modelId}` : reference.modelId;
}

function resolveDurableOutputPolicy(
  resolved: PiModelResolution,
  requestedMaxTokens: number | undefined,
) {
  const hasExplicitSource = resolved.maxOutputTokensSource !== undefined;
  const configuredMaxOutputTokens = hasExplicitSource
    ? resolved.configuredMaxOutputTokens
    : positiveTokenCount(resolved.model.maxTokens);
  const maxOutputTokensSource =
    resolved.maxOutputTokensSource ??
    (configuredMaxOutputTokens !== undefined ? 'catalog' : 'unknown');
  const configuredContextWindow =
    resolved.contextWindowSource !== undefined
      ? resolved.configuredContextWindow
      : positiveTokenCount(resolved.model.contextWindow);
  return resolvePiOutputPolicy({
    api: resolved.model.api,
    configuredMaxOutputTokens,
    maxOutputTokensSource,
    configuredContextWindow,
    requestedMaxTokens,
    isOpenRouter: resolved.isOpenRouter,
  });
}

function classifyZeroOutputContextOverflow(
  message: AssistantMessage,
  configuredContextWindow: number | undefined,
): AssistantMessageEvent | undefined {
  const contextWindow = positiveTokenCount(configuredContextWindow);
  if (
    contextWindow === undefined ||
    message.stopReason !== 'length' ||
    message.usage.output !== 0 ||
    hasResponseContent(message)
  ) {
    return undefined;
  }
  const inputTokens = message.usage.input + message.usage.cacheRead;
  if (inputTokens < contextWindow * 0.99) return undefined;
  return providerErrorEvent(
    { ...message, rawStopReason: message.rawStopReason ?? message.stopReason },
    {
      code: 'context_length_exceeded',
      message: `Request exceeds the context window (${contextWindow} tokens): input tokens (${inputTokens}) left no room for output.`,
      retryable: false,
    },
  );
}

async function* webStream(
  source: AsyncIterable<AssistantMessageEvent>,
  web: PiWebResponse | undefined,
  continueStream: (content: JsonObject[]) => Promise<AsyncIterable<AssistantMessageEvent>>,
  shouldStream: boolean,
  configuredContextWindow?: number,
  signal?: AbortSignal,
): AsyncIterable<AssistantMessageEvent> {
  let previous: AssistantMessage | undefined;
  let lastUsage: AssistantMessage['usage'] | undefined;
  let continuations = 0;
  while (true) {
    let paused: AssistantMessage | undefined;
    for await (const event of source) {
      const offset = previous?.content.length ?? 0;
      if (event.type === 'done') {
        const message = joinResponses(previous, event.message);
        if (
          web &&
          event.message.api === 'anthropic-messages' &&
          event.message.rawStopReason === 'pause_turn'
        ) {
          paused = message;
          lastUsage = event.message.usage;
          break;
        }
        const complete = previous
          ? withPiContinuationUsage(message, event.message.usage, previous.content.length)
          : message;
        const settled = web?.settle(complete) ?? complete;
        if (web?.contentFiltered) {
          yield { type: 'error', reason: 'error', error: settled };
        } else {
          const overflow = classifyZeroOutputContextOverflow(settled, configuredContextWindow);
          if (overflow) yield overflow;
          else yield { ...event, message: settled };
        }
        return;
      }
      if (event.type === 'error') {
        const combined = joinResponses(previous, event.error);
        const checked = web?.contentFiltered ? web.settle(combined) : combined;
        yield {
          ...event,
          error: previous ? withPiContinuationUsage(checked, event.error.usage) : checked,
        };
        return;
      }
      // Finite responses can span several parser events. Publish their settled snapshot once.
      if (!shouldStream || (event.type === 'start' && previous)) continue;
      yield {
        ...event,
        ...('contentIndex' in event ? { contentIndex: event.contentIndex + offset } : {}),
        partial: joinResponses(previous, event.partial),
      };
    }
    if (!paused || !web) return;
    // This is continuation of the same server turn, never a retry of a completed search.
    if (signal?.aborted || continuations >= 5) {
      const failure = providerErrorEvent(
        paused,
        signal?.reason ?? new Error('The provider exceeded the web-search continuation limit.'),
        signal?.aborted,
      );
      yield { ...failure, error: withPiContinuationUsage(failure.error, lastUsage!) };
      return;
    }
    continuations++;
    previous = paused;
    source = await continueStream(web.continueAnthropic(paused.content.length));
  }
}

/** Streaming indices, partial text and billable usage continue across pause_turn responses. */
function joinResponses(
  previous: AssistantMessage | undefined,
  current: AssistantMessage,
): AssistantMessage {
  if (!previous) return current;
  const usage = { ...current.usage, cost: { ...current.usage.cost } };
  for (const key of ['input', 'output', 'cacheRead', 'cacheWrite', 'totalTokens'] as const)
    usage[key] += previous.usage[key];
  for (const key of ['cacheWrite1h', 'reasoning'] as const)
    if (previous.usage[key] !== undefined || usage[key] !== undefined)
      usage[key] = (usage[key] ?? 0) + (previous.usage[key] ?? 0);
  for (const key of ['input', 'output', 'cacheRead', 'cacheWrite', 'total'] as const)
    usage.cost[key] += previous.usage.cost[key];
  return {
    ...current,
    timestamp: previous.timestamp,
    ...(current.durationMs !== undefined
      ? { durationMs: current.timestamp + current.durationMs - previous.timestamp }
      : {}),
    content: [...previous.content, ...current.content],
    diagnostics: [...(previous.diagnostics ?? []), ...(current.diagnostics ?? [])],
    usage,
  };
}

async function* terminalAutoStream(source: AsyncIterable<AssistantMessageEvent>) {
  for await (const event of source) yield event.type === 'error' ? terminalAutoError(event) : event;
}

async function* tracedStream(
  source: AsyncIterable<AssistantMessageEvent>,
  trace: TraceSpan | undefined,
  signal: AbortSignal | undefined,
) {
  let ended = false;
  try {
    for await (const event of source) {
      if (event.type === 'done' || event.type === 'error') {
        const message = event.type === 'done' ? event.message : event.error;
        trace?.end(
          event.type === 'done' ? 'ok' : message.stopReason === 'aborted' ? 'cancelled' : 'error',
          {
            'gen_ai.response.finish_reason': message.stopReason,
            'gen_ai.response.raw_finish_reason': readKnownAiFinishReason(message.rawStopReason),
            ...piModelTerminalErrorAttributes(message),
          },
        );
        ended = true;
      }
      yield event;
    }
  } catch (error) {
    trace?.end(
      signal?.aborted ? 'cancelled' : 'error',
      signal?.aborted ? undefined : piModelErrorAttributes(error, 'stream'),
    );
    ended = true;
    throw error;
  } finally {
    if (!ended)
      trace?.end(
        signal?.aborted ? 'cancelled' : 'error',
        signal?.aborted
          ? undefined
          : piModelErrorAttributes({ code: 'stream_incomplete' }, 'stream'),
      );
  }
}
