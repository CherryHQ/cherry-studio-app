import { Analytics, type BarChartPoint } from '@cherrystudio/ui/components';
import { ContentStack } from '@cherrystudio/ui/layout';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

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
          { color: Analytics.series.unclassified, value: parts.unclassified },
          { color: Analytics.series.secondary, value: parts.output },
          { color: Analytics.series.primary, value: parts.input },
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

  const title =
    metric === 'cost'
      ? t('aiUsage.cost')
      : metric === 'tokens'
        ? totalTokens === null
          ? '—'
          : formatCompactNumber(totalTokens)
        : formatUsageNumber(requestCount, locale);
  const legend =
    metric === 'tokens' && !isEmpty
      ? [
          { label: t('chat.messageUsage.input'), series: Analytics.series.primary },
          { label: t('chat.messageUsage.output'), series: Analytics.series.secondary },
          ...(hasUnclassified
            ? [{ label: t('aiUsage.unclassifiedTokens'), series: Analytics.series.unclassified }]
            : []),
        ]
      : undefined;
  return (
    <ContentStack gap="panel">
      <Analytics.Trend
        title={title}
        showTotal={metric !== 'cost'}
        picker={<AiUsageMetricSelect metric={metric} onChange={onMetricChange} />}
        selection={
          selected
            ? {
                label: selected.label,
                value: selectionValue,
                clearLabel: t('common.clear'),
                onClear: () => setSelectedIndex(undefined),
              }
            : undefined
        }
        legend={legend}
      >
        {charts.map((chart, index) => (
          <Analytics.Plot
            key={chart.key}
            separated={index > 0}
            summary={
              chart.currency
                ? {
                    value: formatUsageCost(chart.total, chart.currency, locale, 'narrowSymbol'),
                    unit: chart.currency,
                  }
                : undefined
            }
            testID="ai-usage-chart"
            points={chart.points}
            color={
              chart.currency && chart.currency !== 'USD'
                ? Analytics.series.comparison
                : Analytics.series.primary
            }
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
          />
        ))}
      </Analytics.Trend>
      <Analytics.Totals
        rows={metrics}
        info={{
          label: t(metric !== 'cost' && costs.length > 0 ? 'aiUsage.cost' : 'aiUsage.costInfo'),
          accessibilityLabel:
            unpricedCount > 0
              ? `${t('aiUsage.costInfo')}, ${t('aiUsage.unpricedCalls', { value: formatUsageNumber(unpricedCount, locale) })}`
              : t('aiUsage.costInfo'),
          text: [
            t('aiUsage.costCoverageDetails', {
              reported: formatUsageNumber(data.providerReportedRequestCount, locale),
              computed: formatUsageNumber(data.computedRequestCount, locale),
              unpriced: formatUsageNumber(unpricedCount, locale),
            }),
            data.stats.totals.estimatedRequestCount > 0 ? t('aiUsage.legacyHint') : '',
          ]
            .filter(Boolean)
            .join('\n'),
        }}
        amounts={
          metric !== 'cost'
            ? costs.map((cost) => ({
                id: cost.currency,
                value: formatUsageCost(cost.total, cost.currency, locale),
              }))
            : undefined
        }
      />
      <Analytics.DetailsLink
        label={t('aiUsage.callDetails')}
        onPress={() => onOpenRecords(selected)}
        value={formatUsageNumber(
          selected ? (totalsByDate.get(selected.date)?.requestCount ?? 0) : requestCount,
          locale,
        )}
      />
    </ContentStack>
  );
}
