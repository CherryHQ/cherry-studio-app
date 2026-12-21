import type { AssistantMessage, AssistantMessageEvent } from '@earendil-works/pi-ai';
import { lazyStream } from '@earendil-works/pi-ai/api/lazy';

import {
  readProviderErrorDiagnostics,
  readProviderErrorMessage,
} from '@/shared/utils/providerDiagnostics';

import type { PiReasoningEffortFallbackAction, PiStreamFn } from './piModelTypes';
import { hasResponseContent, isEmptyContentEvent } from './piStreamEvents';
import { isPiNativeWebActivity } from './piWebTools';

const learned = new Map<string, PiReasoningEffortFallbackAction>();
const MAX_REJECTIONS = 256;
const REQUIRE_NONE_EFFORT_PATTERN =
  /(?:^|[.:;,]\s*|\bor\s+|\bmust\s+)(?:(?:please|you\s+(?:can|must|should))\s+)?set\s+['"`]?reasoning_effort['"`]?\s+to\s+['"`]none['"`]/i;

function rememberFallback(key: string, action: PiReasoningEffortFallbackAction): void {
  learned.set(key, action);
  if (learned.size > MAX_REJECTIONS) learned.delete(learned.keys().next().value!);
}

function requiresNoneEffort(responseBody: unknown, message: string | undefined): boolean {
  const providerMessage = readProviderErrorMessage(responseBody, message);
  return typeof providerMessage === 'string' && REQUIRE_NONE_EFFORT_PATTERN.test(providerMessage);
}

function reasoningEffortRejectionDetails(
  message: AssistantMessage,
): { body: unknown; text: string | undefined } | undefined {
  const failure = message.diagnostics?.findLast(
    (entry) => entry.type === 'provider_response_failure',
  );
  const status = failure?.details?.statusCode ?? failure?.details?.status;
  if (status !== 400 && status !== '400') return undefined;
  const body = failure?.details?.body;
  const text = failure?.error?.message ?? message.errorMessage;
  if (readProviderErrorDiagnostics(body, text).parameter !== 'reasoning_effort') return undefined;
  return { body, text };
}

function rejectedEffortAction(
  message: AssistantMessage,
  sentEffort: string | undefined,
  supportsNoneFallback: boolean,
): PiReasoningEffortFallbackAction | undefined {
  const rejection = reasoningEffortRejectionDetails(message);
  if (!rejection) return undefined;
  if (
    supportsNoneFallback &&
    sentEffort !== 'none' &&
    requiresNoneEffort(rejection.body, rejection.text)
  ) {
    return 'none';
  }
  return sentEffort === undefined ? undefined : 'omit';
}

function isRetryAcceptedEvent(event: AssistantMessageEvent): boolean {
  return event.type !== 'start' && event.type !== 'error' && !isEmptyContentEvent(event);
}

/** Learn only from the final wire payload. A relay may reject an effort or tools combination. */
export function withPiReasoningFallback(stream: PiStreamFn, providerId: string): PiStreamFn {
  return (model, context, options) => {
    if (model.api !== 'openai-completions') return stream(model, context, options);

    async function* run(): AsyncGenerator<AssistantMessageEvent> {
      let sentKey: string | undefined;
      let cachedKey: string | undefined;
      let sentEffort: string | undefined;
      let sentSupportsNone = true;
      let committed = false;
      const pending: AssistantMessageEvent[] = [];
      const source = await stream(model, context, {
        ...options,
        resolveReasoningEffortFallback: (
          wireModel,
          effort,
          hasTools,
          supportsNoneFallback = true,
        ) => {
          const key = JSON.stringify([
            providerId,
            model.baseUrl,
            wireModel,
            model.api,
            effort ?? null,
            hasTools,
            supportsNoneFallback,
          ]);
          const cached = learned.get(key);
          sentEffort = effort;
          sentSupportsNone = supportsNoneFallback;
          sentKey = cached ? undefined : key;
          cachedKey = cached ? key : undefined;
          return cached;
        },
        onProviderStreamEvent: async (event, requestModel) => {
          if (isPiNativeWebActivity(event)) committed = true;
          await options?.onProviderStreamEvent?.(event, requestModel);
        },
      });
      for await (const event of source) {
        if (!committed && (event.type === 'start' || isEmptyContentEvent(event))) {
          pending.push(event);
          continue;
        }
        const preCommitError =
          !committed &&
          event.type === 'error' &&
          event.reason === 'error' &&
          !options?.signal?.aborted &&
          !hasResponseContent(event.error);
        const isEffortRejection = preCommitError && !!reasoningEffortRejectionDetails(event.error);
        if (isEffortRejection && cachedKey) {
          learned.delete(cachedKey);
          // Retry once with the caller's original parameters when a cached fallback becomes stale.
          yield* await stream(model, context, {
            ...options,
            reasoningEffortFallback: undefined,
            resolveReasoningEffortFallback: undefined,
          });
          return;
        }
        const action =
          isEffortRejection && sentKey
            ? rejectedEffortAction(event.error, sentEffort, sentSupportsNone)
            : undefined;
        if (action && sentKey) {
          let retryAccepted = false;
          const retrySource = await stream(model, context, {
            ...options,
            reasoning: undefined,
            reasoningEffortFallback: action,
            onProviderStreamEvent: async (retryEvent, requestModel) => {
              if (!retryAccepted && isPiNativeWebActivity(retryEvent)) {
                retryAccepted = true;
                rememberFallback(sentKey!, action);
              }
              await options?.onProviderStreamEvent?.(retryEvent, requestModel);
            },
          });
          for await (const retryEvent of retrySource) {
            if (!retryAccepted && isRetryAcceptedEvent(retryEvent)) {
              retryAccepted = true;
              rememberFallback(sentKey, action);
            }
            yield retryEvent;
          }
          return;
        }
        committed = true;
        if (pending.length) {
          yield* pending;
          pending.length = 0;
        }
        yield event;
      }
    }
    return lazyStream(model, async () => run(), undefined, options?.signal);
  };
}
