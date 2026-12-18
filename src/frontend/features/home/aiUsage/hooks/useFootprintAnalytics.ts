import { useMemo, useState } from 'react';

import { useQuery } from '@/frontend/data';
import type {
  AiUsageRecordFilters,
  AiUsageRecordMetric,
  AiUsageRecordStatsBucket,
  AiUsageRecordStatsGroupIdentity,
} from '@/shared/data/api/schemas/aiUsageRecords';
import type { Currency } from '@/shared/data/types/model';

import {
  type UsageRange,
  shiftUsageRange,
  usagePeriodDays,
  usageGroupFilters,
  usageGroupKey,
  usageRange,
} from '../utils/aiUsageAnalytics';
import { adaptTimelineBucketsToDailyRecords, type FootprintDay } from '../utils/footprintAdapter';

export type FootprintBreakdownDimension = 'model' | 'source' | 'provider';
export type FootprintChartMode = 'trend' | 'heatmap';
export type FootprintCrossFilterScope = Extract<
  AiUsageRecordStatsGroupIdentity,
  { groupBy: FootprintBreakdownDimension }
>;
export type FootprintCrossFilterScopes = {
  [K in FootprintBreakdownDimension]?: Extract<AiUsageRecordStatsGroupIdentity, { groupBy: K }>;
};

export function useFootprintAnalytics({
  yearWindow,
  unfilteredYearDailyRecords,
}: {
  yearWindow: { from: number; to: number };
  unfilteredYearDailyRecords: readonly FootprintDay[];
}) {
  const [range, setRange] = useState<UsageRange>(() => usageRange('30d'));
  const [todayEnd, setTodayEnd] = useState(() => usageRange('today').to);
  const [metric, setMetric] = useState<AiUsageRecordMetric>('requests');
  const [groupBy, setGroupBy] = useState<FootprintBreakdownDimension>('model');
  const [chartMode, setChartMode] = useState<FootprintChartMode>('trend');
  const [scopes, setScopes] = useState<FootprintCrossFilterScopes>({});
  const [selectedTrendIndex, setSelectedTrendIndex] = useState<number>();
  const [selectedDate, setSelectedDate] = useState<string>();
  const [selectedCurrency, setSelectedCurrency] = useState<Currency>();
  const [datePickerOpen, setDatePickerOpen] = useState(false);

  const activeScopeEntries = Object.values(scopes).filter(
    (scope): scope is FootprintCrossFilterScope => Boolean(scope),
  );
  const hasActiveScopeFilters = activeScopeEntries.length > 0;
  const filters: AiUsageRecordFilters = Object.assign(
    {},
    ...activeScopeEntries.map(usageGroupFilters),
  );

  const analyticsQuery = useQuery('/ai-usage-records/analytics', {
    query: {
      ...filters,
      from: range.from,
      to: range.to,
      groupBy,
      metric: metric === 'cost' ? 'tokens' : metric,
      limit: 8,
    },
  });

  const costs = analyticsQuery.data?.timeline.costTotals ?? [];
  const preferredCost = costs.find((item) => item.currency === selectedCurrency) ?? costs.at(0);
  const costCurrency = metric === 'cost' ? preferredCost?.currency : undefined;

  const costBreakdownQuery = useQuery('/ai-usage-records/analytics', {
    enabled: Boolean(costCurrency),
    query: {
      ...filters,
      from: range.from,
      to: range.to,
      groupBy,
      metric: 'cost',
      currency: costCurrency,
      limit: 8,
    },
  });

  const analyticsData = costCurrency ? costBreakdownQuery.data : analyticsQuery.data;
  // Once scoped, read the displayed amount from the same query as the chart and rankings.
  const activeCost =
    costCurrency && analyticsData
      ? analyticsData.timeline.costTotals.find((item) => item.currency === costCurrency)
      : preferredCost;
  const needsHeatmapQuery =
    chartMode === 'heatmap' && (hasActiveScopeFilters || Boolean(costCurrency));
  const filteredHeatmapQuery = useQuery('/ai-usage-records/timeline', {
    enabled: needsHeatmapQuery,
    query: {
      ...filters,
      from: yearWindow.from,
      to: yearWindow.to,
      metric: costCurrency ? 'cost' : 'requests',
      currency: costCurrency,
      limit: 50,
    },
  });

  const spanDays = usagePeriodDays(range.period);

  const clearSelection = () => {
    setSelectedTrendIndex(undefined);
    setSelectedDate(undefined);
  };
  const selectRange = (next: UsageRange) => {
    setRange(next);
    clearSelection();
  };
  const shiftRange = (direction: -1 | 1) => selectRange(shiftUsageRange(range, direction));
  const selectMetric = (next: AiUsageRecordMetric) => {
    setMetric(next);
    clearSelection();
  };
  const selectCurrency = (next: Currency) => {
    setSelectedCurrency(next);
    selectMetric('cost');
  };

  const toggleBucketScope = (bucket: AiUsageRecordStatsBucket) => {
    if (
      bucket.groupBy !== 'model' &&
      bucket.groupBy !== 'source' &&
      bucket.groupBy !== 'provider'
    ) {
      return;
    }
    const next: FootprintCrossFilterScopes = { ...scopes };
    if (bucket.groupBy === 'model') {
      const existing = scopes.model;
      delete next.model;
      if (!existing || usageGroupKey(existing) !== usageGroupKey(bucket)) {
        if (next.provider && next.provider.providerId !== bucket.providerId) {
          delete next.provider;
        }
        next.model = bucket;
      }
    } else if (bucket.groupBy === 'provider') {
      const existing = scopes.provider;
      delete next.provider;
      if (!existing || usageGroupKey(existing) !== usageGroupKey(bucket)) {
        if (next.model && next.model.providerId !== bucket.providerId) {
          delete next.model;
        }
        next.provider = bucket;
      }
    } else {
      const existing = scopes.source;
      delete next.source;
      if (!existing || usageGroupKey(existing) !== usageGroupKey(bucket)) {
        next.source = bucket;
      }
    }
    setScopes(next);
    clearSelection();
  };

  const clearScope = (dimension: FootprintBreakdownDimension) => {
    const next: FootprintCrossFilterScopes = { ...scopes };
    delete next[dimension];
    setScopes(next);
    clearSelection();
  };

  const refreshAnalytics = () => {
    const nextEnd = usageRange('today').to;
    setTodayEnd(nextEnd);
    if (nextEnd !== todayEnd) clearSelection();
    if (range.period !== 'custom' && range.to === todayEnd && range.to !== nextEnd) {
      selectRange(usageRange(range.period));
    }
    return Promise.all([
      analyticsQuery.refetch(),
      costCurrency ? costBreakdownQuery.refetch() : Promise.resolve(),
      needsHeatmapQuery ? filteredHeatmapQuery.refetch() : Promise.resolve(),
    ]);
  };

  const heatmapDailyRecords = useMemo(() => {
    if (chartMode !== 'heatmap') return [];
    if (!needsHeatmapQuery) return unfilteredYearDailyRecords;
    return adaptTimelineBucketsToDailyRecords(
      filteredHeatmapQuery.data?.buckets ?? [],
      costCurrency,
    );
  }, [
    chartMode,
    costCurrency,
    filteredHeatmapQuery.data,
    needsHeatmapQuery,
    unfilteredYearDailyRecords,
  ]);
  const selectedHeatmapCell = selectedDate
    ? (heatmapDailyRecords.find((day) => day.date === selectedDate) ?? {
        date: selectedDate,
        requests: 0,
        recordCount: 0,
      })
    : undefined;

  const isRefreshing =
    analyticsQuery.isRefreshing ||
    costBreakdownQuery.isRefreshing ||
    filteredHeatmapQuery.isRefreshing;

  return {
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
    selectCurrency,
    selectedTrendIndex,
    selectedHeatmapCell,
    datePickerOpen,
    analyticsData,
    analyticsError:
      analyticsQuery.isError ||
      Boolean(costCurrency && costBreakdownQuery.isError) ||
      (needsHeatmapQuery && filteredHeatmapQuery.isError),
    heatmapLoading: needsHeatmapQuery && !filteredHeatmapQuery.data,
    heatmapDailyRecords,
    isRefreshing,
    selectRange,
    shiftRange,
    selectMetric,
    setGroupBy,
    setChartMode: (next: FootprintChartMode) => {
      setChartMode(next);
      clearSelection();
    },
    setSelectedTrendIndex,
    setSelectedDate,
    setDatePickerOpen,
    toggleBucketScope,
    clearScope,
    refreshAnalytics,
  };
}
