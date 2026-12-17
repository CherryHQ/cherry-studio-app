import { formatAiUsageCost } from '@/frontend/utils/aiUsage';
import type {
  AiUsageRecordFilters,
  AiUsageRecordGroupBy,
  AiUsageRecordGroupIdentity,
  AiUsageRecordGranularity,
  AiUsageRecordMetric,
  AiUsageRecordStatsGroupIdentity,
  AiUsageRecordStatsMetrics,
  AiUsageRecordTimelineBucket,
} from '@/shared/data/api/schemas/aiUsageRecords';
import type { Currency } from '@/shared/data/types/model';

import { addCalendarDays, parseLocalDateKey, toLocalDateKey } from './aiUsageCalendar';

export type UsagePeriod = 'today' | '7d' | '30d' | 'all' | 'custom';
export type UsageRange = { from: number; to: number; period: UsagePeriod };
export type UsagePoint = { date: string; from: number; to: number; value: number | null };

export function usagePeriodDays(period: UsagePeriod): number {
  return period === 'today' ? 1 : period === '7d' ? 7 : period === '30d' ? 30 : 0;
}

export function shiftUsageRange(range: UsageRange, direction: -1 | 1): UsageRange {
  const { period } = range;
  if (period === 'all' || period === 'custom') return range;
  // Move the calendar anchor, then rebuild both inclusive boundaries in local time.
  return usageRange(
    period,
    addCalendarDays(new Date(range.to), usagePeriodDays(period) * direction),
  );
}

export function usageRange(period: Exclude<UsagePeriod, 'custom'>, now = new Date()): UsageRange {
  const start = addCalendarDays(now, 1 - usagePeriodDays(period));
  start.setHours(0, 0, 0, 0);
  const end = addCalendarDays(now, 1);
  end.setHours(0, 0, 0, 0);
  return { from: period === 'all' ? 0 : start.getTime(), to: end.getTime() - 1, period };
}

export function customUsageRange(from: string, to: string): UsageRange | null {
  const valid = (key: string) =>
    /^\d{4}-\d{2}-\d{2}$/.test(key) && toLocalDateKey(parseLocalDateKey(key)) === key;
  if (!valid(from) || !valid(to) || from > to) return null;
  const start = parseLocalDateKey(from);
  start.setHours(0, 0, 0, 0);
  const end = addCalendarDays(parseLocalDateKey(to), 1);
  end.setHours(0, 0, 0, 0);
  if (start.getTime() < 0) return null;
  return { from: start.getTime(), to: end.getTime() - 1, period: 'custom' };
}

export function usageMetricValue(
  item: Pick<AiUsageRecordStatsMetrics, 'totalTokens' | 'requestCount' | 'totalCost'>,
  metric: AiUsageRecordMetric,
): number {
  return metric === 'cost'
    ? item.totalCost
    : metric === 'requests'
      ? item.requestCount
      : item.totalTokens;
}

export function usageKnownMetricValue(
  item: Pick<
    AiUsageRecordStatsMetrics,
    | 'totalTokens'
    | 'requestCount'
    | 'totalCost'
    | 'recordCount'
    | 'tokenRecordCount'
    | 'costRecordCount'
  >,
  metric: AiUsageRecordMetric,
): number | null {
  if (
    item.recordCount > 0 &&
    ((metric === 'tokens' && item.tokenRecordCount === 0) ||
      (metric === 'cost' && item.costRecordCount === 0))
  )
    return null;
  return usageMetricValue(item, metric);
}

export function usageGroupFilters(bucket: AiUsageRecordStatsGroupIdentity): AiUsageRecordFilters {
  switch (bucket.groupBy) {
    case 'provider':
      return { providerId: bucket.providerId };
    case 'model':
      return { providerId: bucket.providerId, modelId: bucket.modelId };
    case 'source':
      return { sourceType: bucket.sourceType, sourceId: bucket.sourceId };
    case 'apiKey':
      return {
        providerId: bucket.providerId,
        apiKeyId: bucket.apiKeyId,
        apiKeyAttribution: bucket.apiKeyAttribution,
        authMethod: bucket.authMethod,
      };
  }
}

export function usageGroupKey(bucket: AiUsageRecordStatsGroupIdentity): string {
  return usageIdentityKey(bucket.groupBy, bucket);
}

export function usageIdentityKey(
  groupBy: AiUsageRecordGroupBy,
  identity: AiUsageRecordGroupIdentity,
): string {
  switch (groupBy) {
    case 'provider':
      return JSON.stringify([identity.providerId]);
    case 'model':
      return JSON.stringify([identity.providerId, identity.modelId]);
    case 'source':
      return JSON.stringify([identity.sourceType, identity.sourceId]);
    case 'apiKey':
      return JSON.stringify([
        identity.providerId,
        identity.apiKeyId,
        identity.apiKeyAttribution,
        identity.authMethod,
      ]);
  }
}

const TIMELINE_SUM_FIELDS = [
  'totalTokens',
  'totalInputTokens',
  'totalOutputTokens',
  'totalNoCacheTokens',
  'totalCacheReadTokens',
  'totalCacheWriteTokens',
  'totalCost',
  'recordCount',
  'tokenRecordCount',
  'costRecordCount',
  'requestCount',
  'estimatedRequestCount',
  'unpricedRequestCount',
] as const;
type UsageTimelineTotal = Pick<
  AiUsageRecordTimelineBucket,
  'date' | 'costCurrency' | (typeof TIMELINE_SUM_FIELDS)[number]
>;

/** Grouped series still represent one total per calendar bucket, including Other. */
export function usageTimelineTotals(
  buckets: readonly AiUsageRecordTimelineBucket[],
): UsageTimelineTotal[] {
  const totals = new Map<string, UsageTimelineTotal>();
  for (const bucket of buckets) {
    const total = totals.get(bucket.date);
    if (total) {
      for (const field of TIMELINE_SUM_FIELDS) total[field] += bucket[field];
    } else {
      totals.set(bucket.date, { ...bucket });
    }
  }
  return [...totals.values()].sort((a, b) => a.date.localeCompare(b.date));
}

/** Only show a split supported by the recorded parent total; never normalize inconsistent parts. */
export function usageTokenParts(total: number | null, input: number, output: number) {
  if (total === null || input + output > total) {
    return { input: 0, output: 0, unclassified: total ?? 0 };
  }
  return { input, output, unclassified: total - input - output };
}

export function usagePoints(
  buckets: readonly UsageTimelineTotal[],
  range: UsageRange,
  firstRecordAt: number | null,
  granularity: AiUsageRecordGranularity,
  metric: AiUsageRecordMetric,
): UsagePoint[] {
  const first = range.from === 0 ? (firstRecordAt ?? range.to) : range.from;
  const cursor = new Date(first);
  cursor.setHours(0, 0, 0, 0);
  if (granularity !== 'day') cursor.setDate(1);
  if (granularity === 'year') cursor.setMonth(0);
  const values = new Map(
    buckets.map((bucket) => [bucket.date, usageKnownMetricValue(bucket, metric)]),
  );
  const points: UsagePoint[] = [];
  while (cursor.getTime() <= range.to) {
    const date = toLocalDateKey(cursor);
    const from = Math.max(first, cursor.getTime());
    if (granularity === 'year') cursor.setFullYear(cursor.getFullYear() + 1);
    else if (granularity === 'month') cursor.setMonth(cursor.getMonth() + 1);
    else cursor.setDate(cursor.getDate() + 1);
    points.push({
      date,
      from,
      to: Math.min(range.to, cursor.getTime() - 1),
      value: values.has(date) ? values.get(date)! : 0,
    });
  }
  return points;
}

export function formatUsageNumber(
  value: number | null,
  locale: string,
  fractionDigits = 0,
): string {
  return value === null
    ? '—'
    : new Intl.NumberFormat(locale, { maximumFractionDigits: fractionDigits }).format(value);
}

export function formatUsageCost(
  value: number | null,
  currency: Currency,
  locale: string,
  currencyDisplay: 'code' | 'narrowSymbol' = 'code',
): string {
  return value === null ? '—' : formatAiUsageCost(value, currency, locale, currencyDisplay);
}

export function formatUsageDate(timestamp: number, locale: string): string {
  return new Intl.DateTimeFormat(locale, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  }).format(timestamp);
}
