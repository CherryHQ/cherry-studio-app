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
import { isContextOverflow } from '@earendil-works/pi-ai/utils/overflow';
import type { CompactionPolicy } from '@earendil-works/pi-durable';

import { defaultAppHeaders } from '@/backend/utils/defaultAppHeaders';
import { readKnownAiFinishReason } from '@/shared/utils/aiFailure';

import type { TraceSpan } from '../../../observability';
import type { RuntimeModel, RuntimeOptions, RuntimeUsageReport } from '../types';
import { projectPiReasoningHistory } from './modelMessages';
import {
  createPiPayloadBudgetError,
  estimateJsonUtf8Bytes,
  normalizePiOverflowError,
  resolvePiCompactionPolicy,
} from './piCompaction';
import { imageModelStream } from './piDurableImageModel';
import { piDurableUsage, withPiContinuationUsage } from './piDurableProjection';
import { piDurableSetupError, protectPiDurableStream } from './piDurableStream';
import {
  piModelErrorAttributes,
  piModelRequestAttributes,
  piModelTerminalErrorAttributes,
  type PiModelFailureStage,
} from './piModelDiagnostics';
import type { PiRuntimeDependencies } from './piModelTypes';
import { resolvePiConversationOutputBudget } from './piOutputReservation';
import { providerErrorEvent } from './piStreamEvents';
import { applyPiWebReplay, PiWebResponse } from './PiWebResponse';
import { applyPiWebTools, PI_WEB_FAILURE_GROUP, type PiWebToolRoutes } from './piWebTools';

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

export type PiRequestPayloadGuard = {
  readonly maxPayloadBytes: number;
  /** Called before rejecting an oversized request so the runtime compacts once per generation. */
  readonly onTriggered: () => void;
  /** Called when an upstream response classifies as context/payload overflow. */
  readonly onOverflowError?: () => void;
};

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
  payloadGuard?: (signal: AbortSignal | undefined) => PiRequestPayloadGuard | undefined,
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
          failureStage = 'model_resolution';
          const resolved = await dependencies.resolveModel(
            { providerId: model.provider, modelId: model.id },
            selected,
            options?.sessionId ?? '',
            undefined,
            options?.signal,
          );
          const requestContext = projectPiReasoningHistory(context, resolved.model, model.id);
          const guard = payloadGuard?.(options?.signal);
          if (guard) {
            const contextBytes = estimateJsonUtf8Bytes(requestContext.messages);
            if (contextBytes > guard.maxPayloadBytes) {
              guard.onTriggered();
              throw createPiPayloadBudgetError(contextBytes, guard.maxPayloadBytes);
            }
          }
          trace?.setAttributes({
            'gen_ai.request.model': resolved.model.id,
            'gen_ai.provider.id': resolved.model.provider,
            'gen_ai.provider.api': resolved.model.api,
          });
          secrets = resolved.redactionValues;
          options?.signal?.throwIfAborted();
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
            const requestStartedAt = Date.now();
            const ceiling = resolved.model.maxTokens;
            // Preserve explicit budget intersections; the registered input cap is not the wire window.
            const explicitMaxTokens =
              options?.maxTokens === undefined && selected.maxOutputTokens === undefined
                ? undefined
                : Math.min(options?.maxTokens ?? ceiling, selected.maxOutputTokens ?? ceiling);
            const maxTokens = resolvePiConversationOutputBudget(
              ceiling,
              resolved.model.contextWindow,
              explicitMaxTokens,
            );
            trace?.setAttributes(piModelRequestAttributes(resolved, requestContext, maxTokens));
            const stream = await resolved.streamFn(resolved.model, requestContext, {
              ...options,
              trace,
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
                        tool?.type === 'deepseek_web_search' || tool?.type === 'deepseek_read_url',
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
                const finalPayload = continuedContent
                  ? {
                      ...(prepared as { messages: unknown[] }),
                      messages: [
                        ...(prepared as { messages: unknown[] }).messages,
                        { role: 'assistant', content: continuedContent },
                      ],
                    }
                  : prepared;
                if (guard && !continuedContent) {
                  const payloadBytes = estimateJsonUtf8Bytes(finalPayload);
                  if (payloadBytes > guard.maxPayloadBytes) {
                    guard.onTriggered();
                    throw createPiPayloadBudgetError(payloadBytes, guard.maxPayloadBytes);
                  }
                }
                return finalPayload;
              },
              ...(web
                ? {
                    onProviderStreamEvent: async (event: unknown, wire: Model<Api>) => {
                      await options?.onProviderStreamEvent?.(event, wire);
                      web.observe(event);
                    },
                  }
                : {}),
              reasoning: thinking === 'off' ? undefined : thinking,
              temperature: selected.temperature ?? options?.temperature,
              maxTokens,
            });
            return measuredStream(
              overflowNormalizedStream(
                protectPiDurableStream(stream, resolved.model, secrets, options?.signal),
                guard,
              ),
              requestStartedAt,
              async (usage, metrics) => {
                await reportUsage?.({
                  requestId: globalThis.crypto.randomUUID(),
                  usage,
                  context: resolved.usageContext,
                  completedAt: Date.now(),
                  metrics,
                });
              },
            );
          };
          // Redaction rewrites diagnostic strings, so web facts join the message after it.
          failureStage = 'stream';
          const protectedStream = webStream(
            await createStream(),
            web,
            async (content) => {
              try {
                return await createStream(content);
              } catch (error) {
                return piDurableSetupError(
                  resolved.model,
                  error,
                  secrets,
                  options?.signal?.aborted,
                );
              }
            },
            resolved.shouldStream !== false,
            options?.signal,
          );
          return tracedStream(protectedStream, trace, options?.signal);
        } catch (error) {
          trace?.end(
            options?.signal?.aborted ? 'cancelled' : 'error',
            options?.signal?.aborted ? undefined : piModelErrorAttributes(error, failureStage),
          );
          return piDurableSetupError(model, error, secrets, options?.signal?.aborted);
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

async function* overflowNormalizedStream(
  source: AsyncIterable<AssistantMessageEvent>,
  guard: PiRequestPayloadGuard | undefined,
): AsyncIterable<AssistantMessageEvent> {
  for await (const event of source) {
    if (event.type === 'error') {
      const normalized = normalizePiOverflowError(event.error);
      if (isContextOverflow(normalized)) guard?.onOverflowError?.();
      yield { ...event, error: normalized };
      return;
    }
    yield event;
  }
}

async function* webStream(
  source: AsyncIterable<AssistantMessageEvent>,
  web: PiWebResponse | undefined,
  continueStream: (content: JsonObject[]) => Promise<AsyncIterable<AssistantMessageEvent>>,
  shouldStream: boolean,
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
        const complete = previous ? withPiContinuationUsage(message, event.message.usage) : message;
        const settled = web?.settle(complete) ?? complete;
        if (web?.contentFiltered) yield { type: 'error', reason: 'error', error: settled };
        else yield { ...event, message: settled };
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
    if (event.type === 'text_delta' || event.type === 'thinking_delta') firstTokenAt ??= now;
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
