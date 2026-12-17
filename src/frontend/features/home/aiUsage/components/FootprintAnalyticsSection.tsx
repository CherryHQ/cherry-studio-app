import {
  ActivityHeatmap,
  Analytics,
  type BarChartPoint,
  ContentState,
  Tabs,
} from '@cherrystudio/ui/components';
import { ContentStack } from '@cherrystudio/ui/layout';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import { formatCompactNumber } from '@/frontend/utils/compactNumber';
import type { Currency } from '@/shared/data/types/model';
import { buildActivityHeatmap, parseLocalDateKey } from '@/shared/footprintReport';

import type { useFootprintAnalytics } from '../hooks/useFootprintAnalytics';
import {
  type UsagePoint,
  type UsageRange,
  customUsageRange,
  formatUsageCost,
  formatUsageNumber,
  shiftUsageRange,
  usageGroupKey,
  usageKnownMetricValue,
  usageMetricValue,
  usagePoints,
  usageRange,
  usageTimelineTotals,
  usageTokenParts,
} from '../utils/aiUsageAnalytics';
import type { AiUsageRecordsRouteInput } from '../utils/aiUsageRecordsRouteParams';
import { localizeHeatmapWeeks, localizedWeekdayLabels } from '../utils/footprintAdapter';
import { usageGroupLabel } from './AiUsageBreakdown';
import { AiUsageDateRangeSheet } from './AiUsageDateRangeSheet';

type UsageChartPoint = UsagePoint & BarChartPoint;

export function FootprintAnalyticsSection({
  locale,
  referenceDate,
  analytics,
  onOpenRecords,
  onOpenDetails,
}: {
  locale: string;
  referenceDate: Date;
  analytics: ReturnType<typeof useFootprintAnalytics>;
  onOpenRecords: (input: AiUsageRecordsRouteInput) => void;
  onOpenDetails: () => void;
}) {
  const { t } = useTranslation();
  const {
    range,
    todayEnd,
    spanDays,
    metric,
    groupBy,
    chartMode,
    scopes,
    filters,
    activeCost,
    costs,
    costCurrency,
    analyticsData,
    analyticsError,
    heatmapDailyRecords,
    selectedTrendIndex,
    selectedHeatmapCell,
    datePickerOpen,
    selectRange: onSelectRange,
    shiftRange: onShiftRange,
    selectMetric: onSelectMetric,
    setGroupBy: onSelectGroupBy,
    setChartMode: onSelectChartMode,
    setSelectedTrendIndex: onSelectTrendIndex,
    setSelectedDate,
    setDatePickerOpen: onSetDatePickerOpen,
    toggleBucketScope: onToggleBucketScope,
    clearScope: onClearScope,
  } = analytics;

  const rangeStart =
    range.period === 'all' ? (analyticsData?.firstRecordAt ?? range.to) : range.from;
  const periodDateFormatter = new Intl.DateTimeFormat(locale, {
    month: 'short',
    day: 'numeric',
    ...(new Date(rangeStart).getFullYear() !== new Date(range.to).getFullYear() ||
    new Date(range.to).getFullYear() !== new Date(todayEnd).getFullYear()
      ? { year: '2-digit' as const }
      : {}),
  });
  const dayDateFormatter = new Intl.DateTimeFormat(locale, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
  const formatCellDate = (dateKey: string) => {
    const parsed = parseLocalDateKey(dateKey);
    return parsed ? dayDateFormatter.format(parsed) : dateKey;
  };

  const { trendPoints, totalsByDate } = useMemo(() => {
    if (!analyticsData) {
      return {
        trendPoints: [] as UsageChartPoint[],
        totalsByDate: new Map<string, ReturnType<typeof usageTimelineTotals>[number]>(),
      };
    }
    const labelFormatter = new Intl.DateTimeFormat(
      locale,
      analyticsData.granularity === 'year'
        ? { year: 'numeric' }
        : analyticsData.granularity === 'month'
          ? { year: '2-digit', month: 'short' }
          : { month: 'short', day: 'numeric' },
    );
    const totals = usageTimelineTotals(analyticsData.timeline.buckets);
    const byDate = new Map(totals.map((item) => [item.date, item]));
    const costByDate = new Map(
      analyticsData.timeline.dailyCosts
        .filter((item) => item.currency === costCurrency)
        .map((item) => [item.date, item.total]),
    );
    const rawPoints = usagePoints(
      totals,
      range,
      analyticsData.firstRecordAt,
      analyticsData.granularity,
      metric === 'cost' ? 'tokens' : metric,
    );
    const chartPoints = rawPoints.map((point): UsageChartPoint => {
      const parsed = parseLocalDateKey(point.date);
      const label = parsed ? labelFormatter.format(parsed) : point.date;
      if (metric === 'cost') {
        const value = costCurrency
          ? (costByDate.get(point.date) ??
            (byDate.get(point.date)?.unpricedRequestCount ? null : 0))
          : null;
        return { ...point, key: point.date, label, value };
      }
      if (metric === 'tokens' && point.value) {
        const bucket = byDate.get(point.date);
        const parts = usageTokenParts(
          point.value,
          bucket?.totalInputTokens ?? 0,
          bucket?.totalOutputTokens ?? 0,
        );
        return {
          ...point,
          key: point.date,
          label,
          segments: [
            { color: Analytics.series.unclassified, value: parts.unclassified },
            { color: Analytics.series.secondary, value: parts.output },
            { color: Analytics.series.primary, value: parts.input },
          ],
        };
      }
      return { ...point, key: point.date, label };
    });
    return { trendPoints: chartPoints, totalsByDate: byDate };
  }, [analyticsData, locale, metric, costCurrency, range]);

  const heatmapWeeks = useMemo(() => {
    if (chartMode !== 'heatmap') return [];
    return localizeHeatmapWeeks(
      buildActivityHeatmap({
        dailyRecords: heatmapDailyRecords,
        referenceDate,
      }),
      locale,
    );
  }, [chartMode, heatmapDailyRecords, locale, referenceDate]);
  const weekdayLabels = useMemo(() => localizedWeekdayLabels(locale), [locale]);
  const isEmpty = !analyticsData || analyticsData.stats.totals.recordCount === 0;
  const requestCount = analyticsData?.stats.totals.requestCount ?? 0;
  const totalTokens = isEmpty ? 0 : (analyticsData.composition.totalTokens ?? null);
  const formatCount = (count: number, records: boolean) =>
    t(records ? 'aiUsage.footprint.recordsCount' : 'aiUsage.footprint.tooltipCount', {
      count,
      formattedCount: formatUsageNumber(count, locale),
    });

  const selectedTrendPoint =
    selectedTrendIndex !== undefined ? trendPoints[selectedTrendIndex] : undefined;

  const formatMetricDisplay = (
    value: number | null,
    currency: Currency | undefined = costCurrency,
  ) => {
    if (value === null) return '—';
    if (metric === 'cost') {
      return currency ? formatUsageCost(value, currency, locale, 'narrowSymbol') : '—';
    }
    return metric === 'tokens' ? formatCompactNumber(value) : formatUsageNumber(value, locale);
  };

  // Active cross-filter chips (`Rest = Silent`: completely hidden when empty).
  const activeFilterChips = [
    ...(['model', 'source', 'provider'] as const).flatMap((dimension) => {
      const scope = scopes[dimension];
      if (!scope) return [];
      const label = usageGroupLabel(scope, t);
      return [
        {
          id: `scope-${dimension}`,
          label,
          removeLabel: t('aiUsage.footprint.removeFilter', { label }),
          onRemove: () => onClearScope(dimension),
          testID: `footprint-active-filter-${dimension}`,
        },
      ];
    }),
    ...(selectedTrendPoint
      ? [
          {
            id: `day-${selectedTrendPoint.date}`,
            label: selectedTrendPoint.label,
            removeLabel: t('aiUsage.footprint.removeFilter', { label: selectedTrendPoint.label }),
            onRemove: () => onSelectTrendIndex(undefined),
            testID: 'footprint-active-filter-day',
          },
        ]
      : []),
    ...(selectedHeatmapCell
      ? [
          {
            id: `heatmap-${selectedHeatmapCell.date}`,
            label: formatCellDate(selectedHeatmapCell.date),
            removeLabel: t('aiUsage.footprint.removeFilter', {
              label: formatCellDate(selectedHeatmapCell.date),
            }),
            onRemove: () => setSelectedDate(undefined),
            testID: 'footprint-active-filter-heatmap-day',
          },
        ]
      : []),
  ];

  // Interactive breakdown rows from live analytics / currency-scoped cost query.
  const breakdownBuckets = (analyticsData?.stats.buckets ?? []).filter(
    (bucket) => metric !== 'cost' || bucket.costRecordCount > 0,
  );
  const breakdownTotal = analyticsData ? usageMetricValue(analyticsData.stats.totals, metric) : 0;
  const activeScopeForDimension = scopes[groupBy];
  const activeScopeKey = activeScopeForDimension ? usageGroupKey(activeScopeForDimension) : null;
  const percentFormatter = new Intl.NumberFormat(locale, {
    style: 'percent',
    maximumFractionDigits: 0,
  });

  const breakdownItems = breakdownBuckets.map((bucket) => {
    const key = usageGroupKey(bucket);
    const label = usageGroupLabel(bucket, t);
    const rawValue = usageKnownMetricValue(bucket, metric);
    const ratio =
      breakdownTotal > 0 && rawValue !== null ? Math.min(1, rawValue / breakdownTotal) : 0;
    const value = formatMetricDisplay(rawValue, bucket.costCurrency ?? costCurrency);
    const shareLabel = rawValue === null ? '—' : percentFormatter.format(ratio);
    const selected = activeScopeKey === key;
    return {
      id: key,
      label,
      caption: bucket.groupBy === 'model' ? bucket.providerName : undefined,
      value,
      shareLabel,
      ratio,
      selected,
      accessibilityLabel: `${label}, ${value}, ${shareLabel}`,
      onPress: () => onToggleBucketScope(bucket),
      testID: `footprint-breakdown-row-${key}`,
    };
  });

  // Compute effective drill-down range & label for Layer 3 records view.
  const heatmapDayRange = selectedHeatmapCell
    ? customUsageRange(selectedHeatmapCell.date, selectedHeatmapCell.date)
    : null;
  const drillRange: UsageRange = selectedTrendPoint
    ? { from: selectedTrendPoint.from, to: selectedTrendPoint.to, period: 'custom' }
    : (heatmapDayRange ?? range);
  const drillScopeLabel = activeFilterChips.map((chip) => chip.label).join(' · ') || undefined;
  const drillTotals = selectedTrendPoint
    ? totalsByDate.get(selectedTrendPoint.date)
    : analyticsData?.stats.totals;
  const drillRecordCount =
    selectedHeatmapCell?.recordCount ??
    (costCurrency ? drillTotals?.costRecordCount : drillTotals?.recordCount) ??
    0;

  const startLabel = periodDateFormatter.format(rangeStart);
  const endLabel = periodDateFormatter.format(range.to);
  const periodRangeLabel = startLabel === endLabel ? startLabel : `${startLabel} – ${endLabel}`;

  const openDayRecords = (dateKey: string) => {
    const dayRange = customUsageRange(dateKey, dateKey);
    if (!dayRange) return;
    onOpenRecords({
      range: dayRange,
      filters,
      costCurrency,
      scopeLabel: formatCellDate(dateKey),
    });
  };

  return (
    <ContentStack gap="section">
      <Analytics.FootprintFilterBar
        activeFilters={activeFilterChips}
        customRange={{
          label: t('aiUsage.periodCustom'),
          selected: range.period === 'custom',
          onPress: () => onSetDatePickerOpen(true),
          testID: 'footprint-range-custom',
        }}
        metricControl={
          <Tabs
            accessibilityLabel={t('aiUsage.metric')}
            items={[
              {
                value: 'requests',
                label: t('aiUsage.calls'),
                testID: 'footprint-metric-requests',
              },
              {
                value: 'tokens',
                label: t('aiUsage.tokens'),
                testID: 'footprint-metric-tokens',
              },
              {
                value: 'cost',
                label: t('aiUsage.cost'),
                testID: 'footprint-metric-cost',
              },
            ]}
            onValueChange={onSelectMetric}
            testID="footprint-metric-tabs"
            value={metric}
            variant="segmented"
          />
        }
        periodRangeLabel={periodRangeLabel}
        periodShift={
          spanDays > 0
            ? {
                previousLabel: t('aiUsage.previousPeriod'),
                nextLabel: t('aiUsage.nextPeriod'),
                previousDisabled: shiftUsageRange(range, -1).from < 0,
                nextDisabled: range.to >= todayEnd,
                onPrevious: () => onShiftRange(-1),
                onNext: () => onShiftRange(1),
              }
            : undefined
        }
        rangeOptions={(
          [
            ['today', t('aiUsage.today')],
            ['7d', t('aiUsage.period7Days')],
            ['30d', t('aiUsage.period30Days')],
            ['all', t('aiUsage.periodAll')],
          ] as const
        ).map(([period, label]) => ({
          id: period,
          label,
          selected: range.period === period,
          onPress: () => onSelectRange(usageRange(period)),
          testID: `footprint-range-${period}`,
        }))}
        sectionTitle={t('aiUsage.footprint.analyticsSectionTitle')}
        testID="footprint-filter-bar"
      />

      {activeCost && costs.length > 1 ? (
        <Tabs
          accessibilityLabel={t('aiUsage.cost')}
          items={costs.map(({ currency }) => ({ value: currency, label: currency }))}
          onValueChange={analytics.selectCurrency}
          testID="footprint-cost-currencies"
          value={activeCost.currency}
          variant="segmented"
        />
      ) : null}

      {analyticsError ? (
        <ContentState.Error
          title={t('aiUsage.loadError')}
          primaryAction={{
            children: t('aiUsage.retry'),
            onPress: () => void analytics.refreshAnalytics(),
          }}
        />
      ) : !analyticsData || analytics.heatmapLoading ? (
        <ContentState.Loading title={t('aiUsage.loading')} />
      ) : (
        <>
          <Analytics.FootprintAnalyticsSurface
            chartModeControl={
              <Tabs
                accessibilityLabel={t('aiUsage.footprint.analyticsSectionTitle')}
                items={[
                  {
                    value: 'trend',
                    label: t('aiUsage.footprint.chartModeTrend'),
                    testID: 'footprint-chart-mode-trend',
                  },
                  {
                    value: 'heatmap',
                    label: t('aiUsage.footprint.chartModeHeatmap'),
                    testID: 'footprint-chart-mode-heatmap',
                  },
                ]}
                layout="hug"
                onValueChange={onSelectChartMode}
                testID="footprint-chart-mode-tabs"
                value={chartMode}
                variant="segmented"
              />
            }
            chartSelection={
              chartMode === 'trend' && selectedTrendPoint
                ? {
                    label: selectedTrendPoint.label,
                    value: formatMetricDisplay(selectedTrendPoint.value),
                    actionLabel: t('aiUsage.viewRecords'),
                    onAction: () =>
                      onOpenRecords({
                        range: {
                          from: selectedTrendPoint.from,
                          to: selectedTrendPoint.to,
                          period: 'custom',
                        },
                        filters,
                        costCurrency,
                        scopeLabel: selectedTrendPoint.label,
                      }),
                    clearLabel: t('common.clear'),
                    onClear: () => onSelectTrendIndex(undefined),
                  }
                : undefined
            }
            chartTitle={
              chartMode === 'trend'
                ? t('aiUsage.footprint.trendChartTitle')
                : t('aiUsage.footprint.heatmapChartTitle')
            }
            kpis={[
              {
                id: 'kpi-requests',
                label: t('aiUsage.calls'),
                value: formatUsageNumber(requestCount, locale),
                emphasized: metric === 'requests',
                testID: 'footprint-kpi-requests',
              },
              {
                id: 'kpi-tokens',
                label: t('aiUsage.tokens'),
                value: totalTokens === null ? '—' : formatCompactNumber(totalTokens),
                emphasized: metric === 'tokens',
                testID: 'footprint-kpi-tokens',
              },
              {
                id: 'kpi-cost',
                label: t('aiUsage.cost'),
                value: activeCost
                  ? formatUsageCost(activeCost.total, activeCost.currency, locale, 'narrowSymbol')
                  : '—',
                emphasized: metric === 'cost',
                testID: 'footprint-kpi-cost',
              },
            ]}
            testID="footprint-analytics-surface"
          >
            {chartMode === 'trend' ? (
              <Analytics.Plot
                accessibilityLabel={t(isEmpty ? 'aiUsage.noRecords' : 'aiUsage.selectPeriod')}
                accessibilityValueText={
                  selectedTrendPoint
                    ? `${selectedTrendPoint.label}, ${formatMetricDisplay(selectedTrendPoint.value)}`
                    : t('aiUsage.rangeTotal')
                }
                color={
                  metric === 'cost' && costCurrency && costCurrency !== 'USD'
                    ? Analytics.series.comparison
                    : Analytics.series.primary
                }
                formatTick={(value) =>
                  metric === 'cost'
                    ? formatUsageNumber(value, locale, 4)
                    : formatCompactNumber(value)
                }
                isEmpty={isEmpty}
                onSelectIndex={onSelectTrendIndex}
                points={trendPoints}
                selectedIndex={selectedTrendIndex}
                testID="footprint-trend-chart"
              />
            ) : (
              <ActivityHeatmap
                accessibilityLabel={t('aiUsage.footprint.heatmapAccessibility')}
                formatCellAccessibilityLabel={(cell) =>
                  t('aiUsage.footprint.heatmapCellAccessibility', {
                    date: formatCellDate(cell.date),
                    activity: formatCount(cell.count, Boolean(costCurrency)),
                  })
                }
                legendLabels={{
                  less: t('aiUsage.footprint.heatmapLess'),
                  more: t('aiUsage.footprint.heatmapMore'),
                  hint: t('aiUsage.footprint.heatmapHint'),
                  clear: t('aiUsage.footprint.heatmapClear'),
                }}
                onSelectDate={(cell) => setSelectedDate(cell?.date)}
                selectedDate={selectedHeatmapCell?.date}
                selection={
                  selectedHeatmapCell
                    ? {
                        date: selectedHeatmapCell.date,
                        dateLabel: formatCellDate(selectedHeatmapCell.date),
                        countLabel: formatCount(
                          selectedHeatmapCell.requests,
                          Boolean(costCurrency),
                        ),
                        actionLabel:
                          selectedHeatmapCell.requests > 0 ? t('aiUsage.viewDetails') : undefined,
                        onAction:
                          selectedHeatmapCell.requests > 0
                            ? () => openDayRecords(selectedHeatmapCell.date)
                            : undefined,
                      }
                    : undefined
                }
                testID="footprint-heatmap"
                weekdayLabels={weekdayLabels}
                weeks={heatmapWeeks}
              />
            )}
          </Analytics.FootprintAnalyticsSurface>

          <Analytics.FootprintBreakdownCard
            dimensionControl={
              <Tabs
                accessibilityLabel={t('aiUsage.distribution')}
                items={[
                  {
                    value: 'model',
                    label: t('chat.messageUsage.model'),
                    testID: 'footprint-dim-model',
                  },
                  {
                    value: 'source',
                    label: t('aiUsage.source'),
                    testID: 'footprint-dim-source',
                  },
                  {
                    value: 'provider',
                    label: t('chat.messageUsage.provider'),
                    testID: 'footprint-dim-provider',
                  },
                ]}
                onValueChange={onSelectGroupBy}
                testID="footprint-dimension-tabs"
                value={groupBy}
                variant="segmented"
              />
            }
            emptyLabel={t(isEmpty ? 'aiUsage.noRecords' : 'aiUsage.unpriced')}
            hint={t('aiUsage.footprint.breakdownHint')}
            items={breakdownItems}
            testID="footprint-breakdown-card"
            title={t('aiUsage.distribution')}
          />

          <ContentStack>
            <Analytics.FootprintQuietLink
              detail={formatCount(drillRecordCount, true)}
              label={t('aiUsage.footprint.viewFilteredRecords')}
              onPress={() =>
                onOpenRecords({
                  range: drillRange,
                  filters,
                  costCurrency,
                  scopeLabel: drillScopeLabel,
                })
              }
              testID="footprint-filtered-records-link"
            />
            <Analytics.FootprintQuietLink
              label={t('aiUsage.footprint.rawBillingLink')}
              onPress={onOpenDetails}
              testID="ai-usage-raw-billing-link"
            />
          </ContentStack>
        </>
      )}

      {datePickerOpen ? (
        <AiUsageDateRangeSheet
          onApply={(next) => {
            onSelectRange(next);
            onSetDatePickerOpen(false);
          }}
          onClose={() => onSetDatePickerOpen(false)}
          range={range}
        />
      ) : null}
    </ContentStack>
  );
}
