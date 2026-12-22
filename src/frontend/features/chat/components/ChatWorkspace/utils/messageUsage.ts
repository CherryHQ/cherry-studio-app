import type { TFunction } from 'i18next';

import { formatCompactNumber } from '@/frontend/utils/compactNumber';
import type { AiUsageRecordEntry } from '@/shared/data/types/aiUsageRecord';
import type { MessageRuntimeTiming, MessageStats } from '@/shared/data/types/message';
import type { Model } from '@/shared/data/types/model';

function knownCount(value: number | null | undefined): number | undefined {
  return value != null && Number.isFinite(value) && value >= 0 ? value : undefined;
}

/**
 * Formats an elapsed reply duration without relying on `Intl.NumberFormat`'s `style: 'unit'`,
 * which Hermes on iOS ignores `maximumFractionDigits` for (rendering raw floats like `395.802秒`).
 *
 * - `< 60s`: up to 1 decimal place (e.g. `7.4s`, `7s`)
 * - `1m–59m`: localized minutes + seconds (e.g. `6m 36s`, `1m`)
 * - `>= 1h`: localized hours + minutes (e.g. `1h 5m`, `2h`)
 */
export function formatReplyDuration(
  durationMs: number | undefined,
  locale: string | undefined,
  t: TFunction,
): string | undefined {
  const validMs = knownCount(durationMs);
  if (validMs === undefined) return undefined;

  const roundedTenths = Math.round(validMs / 100);
  if (roundedTenths < 600) {
    const seconds = roundedTenths / 10;
    const formattedSeconds = new Intl.NumberFormat(locale, {
      maximumFractionDigits: 1,
    }).format(seconds);
    return t('chat.messageUsage.durationSeconds', { seconds: formattedSeconds });
  }

  const totalSeconds = Math.round(validMs / 1000);
  const integerFormat = new Intl.NumberFormat(locale, { maximumFractionDigits: 0 });
  if (totalSeconds < 3600) {
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = totalSeconds % 60;
    return seconds === 0
      ? t('chat.messageUsage.durationMinutes', { minutes: integerFormat.format(minutes) })
      : t('chat.messageUsage.durationMinutesSeconds', {
          minutes: integerFormat.format(minutes),
          seconds: integerFormat.format(seconds),
        });
  }

  const totalMinutes = Math.round(totalSeconds / 60);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return minutes === 0
    ? t('chat.messageUsage.durationHours', { hours: integerFormat.format(hours) })
    : t('chat.messageUsage.durationHoursMinutes', {
        hours: integerFormat.format(hours),
        minutes: integerFormat.format(minutes),
      });
}

export type MessageUsageSummaryDisplay = {
  /** Full spoken summary for accessibility, preserving token units whenever tokens are known. */
  accessibilityLabel: string;
  /** Ordered single-line text candidates from richest to most compact; empty falls back to an icon. */
  candidates: readonly string[];
};

export function buildMessageUsageSummaryDisplay({
  totalTokens,
  durationMs,
  locale,
  t,
}: {
  totalTokens?: number;
  durationMs?: number;
  locale: string | undefined;
  t: TFunction;
}): MessageUsageSummaryDisplay {
  const validTokens = knownCount(totalTokens);
  const compactTokens =
    validTokens === undefined ? undefined : formatCompactNumber(validTokens).replace('K', 'k');
  const tokensWithUnit =
    compactTokens === undefined
      ? undefined
      : t('chat.messageUsage.tokensValue', { value: compactTokens });
  const duration = formatReplyDuration(durationMs, locale, t);
  const accessibilityLabel =
    [tokensWithUnit, duration].filter(Boolean).join(' · ') || t('chat.messageUsage.title');

  const rawCandidates =
    compactTokens !== undefined && duration !== undefined
      ? [`${compactTokens} · ${duration}`, tokensWithUnit!, compactTokens]
      : compactTokens !== undefined
        ? [tokensWithUnit!, compactTokens]
        : duration !== undefined
          ? [duration]
          : [];
  const candidates = rawCandidates.filter(
    (candidate, index) => candidate.length > 0 && rawCandidates.indexOf(candidate) === index,
  );

  return { accessibilityLabel, candidates };
}

export function localMessageUsage(stats: MessageStats | undefined) {
  return {
    totalTokens: getMessageTokenUsage(stats).totalTokens,
    durationMs: getMessageDurationMs(stats),
  };
}

export function getMessageTokenUsage(stats: MessageStats | undefined) {
  return {
    inputTokens: knownCount(stats?.inputTokens),
    outputTokens: knownCount(stats?.outputTokens),
    totalTokens: knownCount(stats?.totalTokens),
  };
}

export function getMessageDurationMs(stats: MessageStats | undefined): number | undefined {
  const timing = stats?.runtimeTiming;
  return timing?.completedAt === undefined
    ? undefined
    : knownCount(timing.completedAt - timing.startedAt);
}

function spanDurationMs(
  timing: MessageRuntimeTiming | undefined,
  kind: 'tool-execution' | 'approval-wait',
) {
  if (timing?.completedAt === undefined) return undefined;
  const end = timing.completedAt;
  const intervals = timing.spans
    .filter((span) => span.kind === kind)
    .map((span) => ({
      start: Math.max(timing.startedAt, span.startedAt),
      end: Math.min(end, span.completedAt ?? end),
    }))
    .filter((span) => span.end > span.start)
    .sort((left, right) => left.start - right.start);
  if (!intervals.length) return undefined;

  let duration = 0;
  let previousEnd = timing.startedAt;
  for (const interval of intervals) {
    duration += Math.max(0, interval.end - Math.max(previousEnd, interval.start));
    previousEnd = Math.max(previousEnd, interval.end);
  }
  return duration;
}

export function getMessageUsageDetails(
  stats: MessageStats | undefined,
  records: readonly AiUsageRecordEntry[],
  model: Pick<Model, 'modelId' | 'providerId'> | undefined,
) {
  const tokens = getMessageTokenUsage(stats);
  const durationMs = getMessageDurationMs(stats);
  // The message's providerPerformance also includes image tools and other models.
  const modelInvocations = records.filter(
    (record) =>
      model !== undefined &&
      record.recordKind === 'invocation' &&
      record.modality === 'language' &&
      record.providerId === model.providerId &&
      record.modelId === model.modelId,
  );
  const firstTokenMs = knownCount(modelInvocations[0]?.timeFirstTokenMs);
  let measuredOutputTokens = 0;
  let generationDurationMs = 0;
  for (const invocation of modelInvocations) {
    const outputTokens = knownCount(invocation.outputTokens);
    const completionMs = knownCount(invocation.timeCompletionMs);
    if (outputTokens === undefined || completionMs === undefined || completionMs === 0) continue;

    const invocationFirstTokenMs = knownCount(invocation.timeFirstTokenMs);
    measuredOutputTokens += outputTokens;
    generationDurationMs +=
      invocationFirstTokenMs !== undefined && invocationFirstTokenMs < completionMs
        ? completionMs - invocationFirstTokenMs
        : completionMs;
  }

  return {
    ...tokens,
    noCacheTokens: knownCount(stats?.inputTokenDetails?.noCacheTokens),
    cacheReadTokens: knownCount(stats?.inputTokenDetails?.cacheReadTokens),
    cacheWriteTokens: knownCount(stats?.inputTokenDetails?.cacheWriteTokens),
    reasoningTokens: knownCount(stats?.outputTokenDetails?.reasoningTokens),
    costs: stats?.costs ?? [],
    requestCount: stats?.requestCount,
    hasUnpricedRecords: (stats?.unpricedRequestCount ?? 0) > 0,
    durationMs,
    firstTokenMs,
    modelTokensPerSecond:
      generationDurationMs > 0 ? measuredOutputTokens / (generationDurationMs / 1000) : undefined,
    endToEndTokensPerSecond:
      tokens.outputTokens !== undefined && durationMs !== undefined && durationMs > 0
        ? tokens.outputTokens / (durationMs / 1000)
        : undefined,
    toolDurationMs: spanDurationMs(stats?.runtimeTiming, 'tool-execution'),
    approvalDurationMs: spanDurationMs(stats?.runtimeTiming, 'approval-wait'),
  };
}
