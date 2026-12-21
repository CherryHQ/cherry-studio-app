import type { Api, AssistantMessageEvent, Model, SimpleStreamOptions } from '@earendil-works/pi-ai';
import { AssistantMessageEventStream } from '@earendil-works/pi-ai/utils/event-stream';

import { linkAbortSignals } from '@/backend/utils/linkAbortSignals';
import { CloudAccessError, type CloudAccount } from '@/shared/contracts/cloud';
import { classifyAutoFallbackError } from '@/shared/contracts/cloudAutoErrorClassifier';
import {
  type AutoModelAttempt,
  type AutoModelTurnPlan,
  getExhaustedQuotaPoolModelIds,
} from '@/shared/contracts/cloudAutoRouter';

import type { RuntimeUsageReport } from '../types';
import { protectPiDurableStream } from './piDurableStream';
import type { PiModelResolution } from './piModelTypes';
import {
  emptyAssistantMessage,
  hasResponseContent,
  isEmptyContentEvent,
  measuredStream,
  type PiStreamErrorEvent,
  providerErrorEvent,
} from './piStreamEvents';

export type AutoFallbackCallbacks = {
  onSwitching?: (displayName: string, modelId: string) => void;
  onLocked?: (attempt: AutoModelAttempt, resolution: PiModelResolution) => void;
  onUsage?: (
    attempt: AutoModelAttempt,
    resolution: PiModelResolution,
    usage: RuntimeUsageReport['usage'],
    metrics: RuntimeUsageReport['metrics'],
  ) => Promise<void>;
  onModelUnavailable?: () => void;
};

export type AutoModelAttemptStarter = (
  attempt: AutoModelAttempt,
  signal: AbortSignal,
  onNativeWebActivity: () => void,
) => Promise<{
  resolution: PiModelResolution;
  stream: AsyncIterable<AssistantMessageEvent>;
}>;

const ACCOUNT_TERMINAL_CLOUD_ACCESS_REASONS = new Set([
  'signed_out',
  'reauth_required',
  'account_disabled',
]);

export function createAutoModelFallbackStream({
  plan,
  placeholderModel,
  signal,
  startAttempt,
  account,
  callbacks,
}: {
  plan: AutoModelTurnPlan;
  placeholderModel: Model<Api>;
  signal?: SimpleStreamOptions['signal'];
  startAttempt: AutoModelAttemptStarter;
  account?: CloudAccount | null;
  callbacks?: AutoFallbackCallbacks;
}): AssistantMessageEventStream {
  const output = new AssistantMessageEventStream();
  let started = false;
  let committed = false;
  const buffered: AssistantMessageEvent[] = [];
  let partial = emptyAssistantMessage(placeholderModel);

  const emit = (event: AssistantMessageEvent) => {
    if (!started) {
      output.push({ type: 'start', partial });
      started = true;
    }
    for (const pending of buffered) output.push(pending);
    buffered.length = 0;
    output.push(event);
  };

  void (async () => {
    try {
      const maxAttempts = Math.max(1, plan.fallback.max_attempts);
      const triedModelIds = new Set<string>();
      const skippedModelIds = new Set<string>();
      let attemptsMade = 0;
      let lastFailure: PiStreamErrorEvent | undefined;

      for (const attempt of plan.attempts) {
        signal?.throwIfAborted();
        if (triedModelIds.has(attempt.modelId) || skippedModelIds.has(attempt.modelId)) continue;
        if (attemptsMade >= maxAttempts) break;

        triedModelIds.add(attempt.modelId);
        attemptsMade += 1;
        if (attemptsMade > 1) {
          callbacks?.onSwitching?.(attempt.displayName, attempt.modelId);
        }

        const attemptController = new AbortController();
        const linked = linkAbortSignals(
          signal ? [signal, attemptController.signal] : [attemptController.signal],
        );
        const attemptStartedAt = Date.now();
        let failure: PiStreamErrorEvent | undefined;
        let candidateAccessSkipped = false;
        let shouldRefreshForAccess = false;
        let resolved: PiModelResolution | undefined;
        let capturedUsage:
          | { usage: RuntimeUsageReport['usage']; metrics: RuntimeUsageReport['metrics'] }
          | undefined;

        const lockAttempt = () => {
          if (committed) return;
          committed = true;
          if (resolved) callbacks?.onLocked?.(attempt, resolved);
        };

        try {
          const startedAttempt = await startAttempt(attempt, linked.signal, lockAttempt);
          resolved = startedAttempt.resolution;
          linked.signal.throwIfAborted();
          partial = emptyAssistantMessage(resolved.model);
          const events = measuredStream(
            protectPiDurableStream(
              startedAttempt.stream,
              resolved.model,
              resolved.redactionValues,
              linked.signal,
            ),
            attemptStartedAt,
            async (usage, metrics) => {
              capturedUsage = { usage, metrics };
            },
          );

          for await (const event of events) {
            signal?.throwIfAborted();
            partial =
              event.type === 'done'
                ? event.message
                : event.type === 'error'
                  ? event.error
                  : event.partial;
            if (event.type === 'start') continue;
            if (event.type === 'error') {
              if (committed || hasResponseContent(event.error)) {
                lockAttempt();
                emit(event);
                if (capturedUsage && resolved) {
                  await callbacks?.onUsage?.(
                    attempt,
                    resolved,
                    capturedUsage.usage,
                    capturedUsage.metrics,
                  );
                }
                return;
              }
              failure = event;
              break;
            }
            if (!committed && isEmptyContentEvent(event)) {
              buffered.push(event);
              continue;
            }
            lockAttempt();
            emit(event);
            if (event.type === 'done') {
              if (capturedUsage && resolved) {
                await callbacks?.onUsage?.(
                  attempt,
                  resolved,
                  capturedUsage.usage,
                  capturedUsage.metrics,
                );
              }
              return;
            }
          }

          if (!failure) {
            if (committed) {
              throw new Error('The model response ended without a terminal event.');
            }
            failure = providerErrorEvent(
              partial,
              new Error('The model response ended without a terminal event.'),
              signal?.aborted,
            );
          }
        } catch (error) {
          if (
            !committed &&
            !signal?.aborted &&
            error instanceof CloudAccessError &&
            !ACCOUNT_TERMINAL_CLOUD_ACCESS_REASONS.has(error.reason)
          ) {
            candidateAccessSkipped = true;
            shouldRefreshForAccess = error.reason === 'unavailable';
          }
          failure = providerErrorEvent(partial, error, signal?.aborted);
          if (committed) {
            emit(failure);
            return;
          }
        } finally {
          if (!committed) attemptController.abort();
          linked.dispose();
        }

        lastFailure = failure;
        if (signal?.aborted || hasResponseContent(failure.error)) {
          emit(failure);
          return;
        }

        const hasRemainingAttempt =
          attemptsMade < maxAttempts &&
          plan.attempts.some(
            (candidate) =>
              !triedModelIds.has(candidate.modelId) && !skippedModelIds.has(candidate.modelId),
          );

        if (candidateAccessSkipped) {
          if (shouldRefreshForAccess) callbacks?.onModelUnavailable?.();
          if (hasRemainingAttempt) {
            buffered.length = 0;
            continue;
          }
          emit(failure);
          return;
        }

        const classification = classifyAutoFallbackError(failure.error, signal?.aborted);
        if (classification.shouldRefreshPolicy) {
          callbacks?.onModelUnavailable?.();
        }
        if (classification.category === 'quota_exhausted') {
          for (const siblingId of getExhaustedQuotaPoolModelIds(account ?? null, attempt.modelId)) {
            skippedModelIds.add(siblingId);
          }
        }

        const canRetryCategory =
          classification.category !== null &&
          plan.fallback.retry_on_errors.includes(classification.category) &&
          !(classification.category === 'rate_limited' && classification.isGlobalRateLimit);

        if (canRetryCategory && hasRemainingAttempt) {
          buffered.length = 0;
          continue;
        }

        emit(failure);
        return;
      }

      emit(
        lastFailure ??
          providerErrorEvent(
            partial,
            new Error('No matching Auto model candidate could complete the request.'),
            signal?.aborted,
          ),
      );
    } catch (error) {
      emit(providerErrorEvent(partial, error, signal?.aborted));
    } finally {
      output.end();
    }
  })();

  return output;
}
