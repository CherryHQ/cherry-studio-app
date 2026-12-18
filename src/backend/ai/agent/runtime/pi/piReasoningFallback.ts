import type { AssistantMessage, AssistantMessageEvent } from '@earendil-works/pi-ai';
import { lazyStream } from '@earendil-works/pi-ai/api/lazy';

import { readProviderErrorDiagnostics } from '@/shared/utils/providerDiagnostics';

import type { PiStreamFn } from './piModelTypes';
import { hasResponseContent, isEmptyContentEvent } from './piStreamEvents';
import { isPiNativeWebActivity } from './piWebTools';

const rejected = new Set<string>();
const MAX_REJECTIONS = 256;

function rejectedEffort(message: AssistantMessage): boolean {
  const failure = message.diagnostics?.findLast(
    (entry) => entry.type === 'provider_response_failure',
  );
  const status = failure?.details?.statusCode ?? failure?.details?.status;
  if (status !== 400 && status !== '400') return false;
  return (
    readProviderErrorDiagnostics(
      failure?.details?.body,
      failure?.error?.message ?? message.errorMessage,
    ).parameter === 'reasoning_effort'
  );
}

/** Learn only from the final wire payload. A relay may reject just one effort or tools combination. */
export function withPiReasoningFallback(stream: PiStreamFn, providerId: string): PiStreamFn {
  return (model, context, options) => {
    if (model.api !== 'openai-completions') return stream(model, context, options);

    async function* run(): AsyncGenerator<AssistantMessageEvent> {
      let sentKey: string | undefined;
      let committed = false;
      const pending: AssistantMessageEvent[] = [];
      const source = await stream(model, context, {
        ...options,
        shouldOmitReasoningEffort: (wireModel, effort, hasTools) => {
          const key = JSON.stringify([
            providerId,
            model.baseUrl,
            wireModel,
            model.api,
            effort,
            hasTools,
          ]);
          sentKey = rejected.has(key) ? undefined : key;
          return sentKey === undefined;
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
        if (
          !committed &&
          sentKey &&
          event.type === 'error' &&
          event.reason === 'error' &&
          !options?.signal?.aborted &&
          !hasResponseContent(event.error) &&
          rejectedEffort(event.error)
        ) {
          rejected.add(sentKey);
          if (rejected.size > MAX_REJECTIONS) rejected.delete(rejected.values().next().value!);
          yield* await stream(model, context, {
            ...options,
            reasoning: undefined,
            omitReasoningEffort: true,
          });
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
