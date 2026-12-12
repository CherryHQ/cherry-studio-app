import ChevronRightIcon from '@cherrystudio/app-icons/icons/chevron-right';
import InfoIcon from '@cherrystudio/app-icons/icons/info';
import XIcon from '@cherrystudio/app-icons/icons/x';
import { BarChart, type BarChartPoint, Button, InfoPopover } from '@cherrystudio/ui/components';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, Text, View } from 'react-native';

import { formatCompactNumber } from '@/frontend/utils/compactNumber';
import type {
  AiUsageRecordAnalyticsResponse,
  AiUsageRecordMetric,
} from '@/shared/data/api/schemas/aiUsageRecords';

import {
  formatUsageCost,
  formatUsageNumber,
  usageKnownMetricValue,
  usagePoints,
  usageTimelineTotals,
  usageTokenParts,
  type UsagePoint,
  type UsageRange,
} from '../utils/aiUsageAnalytics';
import { parseLocalDateKey } from '../utils/aiUsageCalendar';
import { AiUsageMetricSelect } from './AiUsageBreakdown';

type UsageChartPoint = UsagePoint & BarChartPoint;

export function AiUsageTrend({
  data,
  range,
  metric,
  locale,
  onMetricChange,
  onOpenRecords,
}: {
  data: AiUsageRecordAnalyticsResponse;
  range: UsageRange;
  metric: AiUsageRecordMetric;
  locale: string;
  onMetricChange: (metric: AiUsageRecordMetric) => void;
  onOpenRecords: (point?: UsagePoint) => void;
}) {
  const { t } = useTranslation();
  const [selectedIndex, setSelectedIndex] = useState<number>();
  const { points, totalsByDate, hasUnclassified } = useMemo(() => {
    const dateFormatter = new Intl.DateTimeFormat(
      locale,
      data.granularity === 'year'
        ? { year: 'numeric' }
        : data.granularity === 'month'
          ? { year: '2-digit', month: 'short' }
          : { month: 'short', day: 'numeric' },
    );
    const totals = usageTimelineTotals(data.timeline.buckets);
    const totalsByDate = new Map(totals.map((item) => [item.date, item]));
    let hasUnclassified = false;
    const points = usagePoints(
      totals,
      range,
      data.firstRecordAt,
      data.granularity,
      metric === 'cost' ? 'tokens' : metric,
    ).map((point): UsageChartPoint => {
      const label = dateFormatter.format(parseLocalDateKey(point.date));
      const bar = { ...point, key: point.date, label };
      if (metric !== 'tokens' || !point.value) return bar;
      const bucket = totalsByDate.get(point.date);
      const parts = usageTokenParts(
        point.value,
        bucket?.totalInputTokens ?? 0,
        bucket?.totalOutputTokens ?? 0,
      );
      if (parts.unclassified > 0) hasUnclassified = true;
      return {
        ...bar,
        segments: [
          { color: 5, value: parts.unclassified },
          { color: 2, value: parts.output },
          { color: 1, value: parts.input },
        ],
      };
    });
    return { points, totalsByDate, hasUnclassified };
  }, [data, locale, metric, range]);
  const selected = selectedIndex === undefined ? undefined : points[selectedIndex];
  const isEmpty = data.stats.totals.recordCount === 0;
  const totalTokens = isEmpty ? 0 : data.composition.totalTokens;
  const requestCount = data.stats.totals.requestCount;
  const unpricedCount = data.stats.totals.unpricedRequestCount;
  const costs = data.timeline.costTotals;
  const costByDate = new Map(
    data.timeline.dailyCosts.map((item) => [`${item.date}:${item.currency}`, item.total]),
  );
  const charts =
    metric === 'cost' && costs.length > 0
      ? costs.map((cost) => ({
          key: cost.currency,
          currency: cost.currency,
          total: cost.total,
          points: points.map((point) => ({
            ...point,
            value:
              costByDate.get(`${point.date}:${cost.currency}`) ??
              (totalsByDate.get(point.date)?.unpricedRequestCount ? null : 0),
          })),
        }))
      : [
          {
            key: metric,
            currency: undefined,
            total: metric === 'cost' ? null : usageKnownMetricValue(data.stats.totals, metric),
            points: metric === 'cost' ? points.map((point) => ({ ...point, value: null })) : points,
          },
        ];
  const metricLabel = t(
    metric === 'tokens'
      ? 'aiUsage.tokens'
      : metric === 'requests'
        ? 'aiUsage.calls'
        : 'aiUsage.cost',
  );
  const metrics: [string, string][] = [];
  if (metric !== 'requests')
    metrics.push([t('aiUsage.calls'), formatUsageNumber(requestCount, locale)]);
  if (metric !== 'tokens')
    metrics.push([
      t('aiUsage.tokens'),
      totalTokens === null ? '—' : formatCompactNumber(totalTokens),
    ]);
  if (metric === 'cost' && data.composition.imageCount !== null)
    metrics.push([t('aiUsage.images'), formatUsageNumber(data.composition.imageCount, locale)]);
  const selectionValue = selected
    ? charts
        .map((chart) => {
          const value = chart.points[selectedIndex!]?.value ?? null;
          return chart.currency
            ? formatUsageCost(value, chart.currency, locale)
            : value === null
              ? '—'
              : metric === 'tokens'
                ? formatCompactNumber(value)
                : formatUsageNumber(value, locale);
        })
        .join(' · ')
    : '';

  return (
    <View className="gap-5">
      <View className="gap-4 rounded-3xl bg-card p-5">
        <View className="flex-row flex-wrap items-center justify-between gap-3">
          <Text
            className={
              metric === 'cost'
                ? 'font-medium text-base text-foreground'
                : 'font-semibold text-4xl text-foreground'
            }
            style={{ fontVariant: ['tabular-nums'] }}
          >
            {metric === 'cost'
              ? t('aiUsage.cost')
              : metric === 'tokens'
                ? totalTokens === null
                  ? '—'
                  : formatCompactNumber(totalTokens)
                : formatUsageNumber(requestCount, locale)}
          </Text>
          <AiUsageMetricSelect metric={metric} onChange={onMetricChange} />
        </View>
        <View className="min-h-8 flex-row flex-wrap items-center justify-between gap-2">
          {selected ? (
            <>
              <Text className="text-muted-foreground text-xs">{selected.label}</Text>
              <View className="min-w-0 shrink flex-row items-center gap-2">
                <Text className="shrink text-right font-medium text-foreground text-xs">
                  {selectionValue}
                </Text>
                <Button
                  size="xs"
                  variant="ghost"
                  icon={<XIcon />}
                  accessibilityLabel={t('common.clear')}
                  onPress={() => setSelectedIndex(undefined)}
                />
              </View>
            </>
          ) : metric === 'tokens' && !isEmpty ? (
            <View className="flex-row flex-wrap items-center gap-4">
              {[
                [t('chat.messageUsage.input'), 'bg-chart-1'],
                [t('chat.messageUsage.output'), 'bg-chart-2'],
                ...(hasUnclassified ? [[t('aiUsage.unclassifiedTokens'), 'bg-chart-5']] : []),
              ].map(([label, color]) => (
                <View key={label} className="flex-row items-center gap-1.5">
                  <View className={`size-1.5 rounded-full ${color}`} />
                  <Text className="text-muted-foreground text-xs">{label}</Text>
                </View>
              ))}
            </View>
          ) : null}
        </View>
        {charts.map((chart, index) => (
          <View
            className={index ? 'gap-4 border-t border-border-subtle pt-5' : 'gap-4'}
            key={chart.key}
          >
            {chart.currency ? (
              <View className="flex-row items-baseline justify-between gap-3">
                <Text
                  className="shrink font-semibold text-2xl text-foreground"
                  style={{ fontVariant: ['tabular-nums'] }}
                >
                  {formatUsageCost(chart.total, chart.currency, locale, 'narrowSymbol')}
                </Text>
                <Text className="text-muted-foreground text-xs">{chart.currency}</Text>
              </View>
            ) : null}
            <BarChart
              testID="ai-usage-chart"
              points={chart.points}
              color={chart.currency && chart.currency !== 'USD' ? 3 : 1}
              isEmpty={isEmpty}
              accessibilityLabel={t(isEmpty ? 'aiUsage.noRecords' : 'aiUsage.selectPeriod')}
              accessibilityValueText={
                selected && selectedIndex !== undefined
                  ? [
                      selected.label + ',',
                      chart.currency
                        ? formatUsageCost(
                            chart.points[selectedIndex]?.value ?? null,
                            chart.currency,
                            locale,
                          )
                        : formatUsageNumber(chart.points[selectedIndex]?.value ?? null, locale),
                      metricLabel,
                    ].join(' ')
                  : t('aiUsage.rangeTotal')
              }
              formatTick={(value) =>
                metric === 'cost' ? formatUsageNumber(value, locale, 4) : formatCompactNumber(value)
              }
              selectedIndex={selectedIndex}
              onSelectIndex={setSelectedIndex}
              height={chart.currency ? 112 : 184}
            />
          </View>
        ))}
      </View>
      <View className="gap-1 px-1">
        {metrics.map(([label, amount]) => (
          <View className="min-h-9 flex-row items-center justify-between gap-4" key={label}>
            <Text className="min-w-0 flex-1 text-muted-foreground text-sm">{label}</Text>
            <Text
              className="max-w-[60%] shrink text-right font-medium text-base text-foreground"
              style={{ fontVariant: ['tabular-nums'] }}
            >
              {amount}
            </Text>
          </View>
        ))}
        <View className="flex-row items-center justify-between gap-4">
          <InfoPopover
            accessibilityLabel={
              unpricedCount > 0
                ? `${t('aiUsage.costInfo')}, ${t('aiUsage.unpricedCalls', { value: formatUsageNumber(unpricedCount, locale) })}`
                : t('aiUsage.costInfo')
            }
            text={[
              t('aiUsage.costCoverageDetails', {
                reported: formatUsageNumber(data.providerReportedRequestCount, locale),
                computed: formatUsageNumber(data.computedRequestCount, locale),
                unpriced: formatUsageNumber(unpricedCount, locale),
              }),
              data.stats.totals.estimatedRequestCount > 0 ? t('aiUsage.legacyHint') : '',
            ]
              .filter(Boolean)
              .join('\n')}
          >
            <View className="min-h-9 flex-row items-center gap-1.5">
              <Text className="text-muted-foreground text-sm">
                {t(metric !== 'cost' && costs.length > 0 ? 'aiUsage.cost' : 'aiUsage.costInfo')}
              </Text>
              <InfoIcon className="size-3.5 text-muted-foreground" />
            </View>
          </InfoPopover>
          {metric !== 'cost' && costs.length > 0 ? (
            <View className="min-w-0 max-w-[60%] shrink items-end gap-1">
              {costs.map((cost) => (
                <Text
                  className="text-right font-medium text-base text-foreground"
                  key={cost.currency}
                  style={{ fontVariant: ['tabular-nums'] }}
                >
                  {formatUsageCost(cost.total, cost.currency, locale)}
                </Text>
              ))}
            </View>
          ) : null}
        </View>
      </View>
      <Pressable
        accessibilityRole="button"
        onPress={() => onOpenRecords(selected)}
        className="min-h-14 flex-row items-center justify-between gap-3 border-t border-border-subtle px-1 py-3"
      >
        <Text className="min-w-0 flex-1 text-foreground text-sm">{t('aiUsage.callDetails')}</Text>
        <View className="flex-row items-center gap-1.5">
          <Text className="text-muted-foreground text-xs">
            {formatUsageNumber(
              selected ? (totalsByDate.get(selected.date)?.requestCount ?? 0) : requestCount,
              locale,
            )}
          </Text>
          <ChevronRightIcon className="size-4 text-muted-foreground" />
        </View>
      </Pressable>
    </View>
  );
}
