import type { ActivityHeatmapCellItem } from '@cherrystudio/ui/components';
import { useState } from 'react';

import { useQuery } from '@/frontend/data';
import type {
  AiUsageRecordFilters,
  AiUsageRecordMetric,
  AiUsageRecordStatsBucket,
  AiUsageRecordStatsGroupIdentity,
} from '@/shared/data/api/schemas/aiUsageRecords';
import type { DailyActivityRecord } from '@/shared/footprintReport';

import {
  type UsageRange,
  usageGroupFilters,
  usageGroupKey,
  usageRange,
} from '../utils/aiUsageAnalytics';
import { addCalendarDays } from '../utils/aiUsageCalendar';
import { adaptTimelineBucketsToDailyRecords } from '../utils/footprintAdapter';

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
  unfilteredYearDailyRecords: readonly DailyActivityRecord[];
}) {
  const [range, setRange] = useState<UsageRange>(() => usageRange('30d'));
  const [todayEnd, setTodayEnd] = useState(() => usageRange('today').to);
  const [metric, setMetric] = useState<AiUsageRecordMetric>('requests');
  const [groupBy, setGroupBy] = useState<FootprintBreakdownDimension>('model');
  const [chartMode, setChartMode] = useState<FootprintChartMode>('trend');
  const [scopes, setScopes] = useState<FootprintCrossFilterScopes>({});
  const [selectedTrendIndex, setSelectedTrendIndex] = useState<number>();
  const [selectedHeatmapCell, setSelectedHeatmapCell] = useState<ActivityHeatmapCellItem>();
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
    keepPreviousData: true,
    query: {
      ...filters,
      from: range.from,
      to: range.to,
      groupBy,
      metric: metric === 'cost' ? 'tokens' : metric,
      limit: 8,
    },
  });

  const primaryCurrency = analyticsQuery.data?.timeline.costTotals[0]?.currency;

  const costBreakdownQuery = useQuery('/ai-usage-records/analytics', {
    enabled: metric === 'cost' && Boolean(primaryCurrency),
    keepPreviousData: true,
    query: {
      ...filters,
      from: range.from,
      to: range.to,
      groupBy,
      metric: 'cost',
      currency: primaryCurrency,
      limit: 8,
    },
  });

  const filteredHeatmapQuery = useQuery('/ai-usage-records/timeline', {
    enabled: chartMode === 'heatmap' && hasActiveScopeFilters,
    keepPreviousData: true,
    query: {
      ...filters,
      from: yearWindow.from,
      to: yearWindow.to,
      metric: 'requests',
      limit: 50,
    },
  });

  const spanDays =
    range.period === 'today' ? 1 : range.period === '7d' ? 7 : range.period === '30d' ? 30 : 0;

  const selectRange = (next: UsageRange) => {
    setRange(next);
    setSelectedTrendIndex(undefined);
  };

  const shiftRange = (direction: -1 | 1) => {
    if (spanDays <= 0) return;
    selectRange({
      ...range,
      from: addCalendarDays(new Date(range.from), spanDays * direction).getTime(),
      to: addCalendarDays(new Date(range.to + 1), spanDays * direction).getTime() - 1,
    });
  };

  const selectMetric = (next: AiUsageRecordMetric) => {
    setMetric(next);
    setSelectedTrendIndex(undefined);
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
    setSelectedTrendIndex(undefined);
    setSelectedHeatmapCell(undefined);
  };

  const clearScope = (dimension: FootprintBreakdownDimension) => {
    const next: FootprintCrossFilterScopes = { ...scopes };
    delete next[dimension];
    setScopes(next);
    setSelectedTrendIndex(undefined);
    setSelectedHeatmapCell(undefined);
  };

  const refreshAnalytics = () => {
    const nextEnd = usageRange('today').to;
    setTodayEnd(nextEnd);
    if (range.period !== 'custom' && range.to === todayEnd) {
      setRange(usageRange(range.period));
    }
    return Promise.all([
      analyticsQuery.refetch(),
      metric === 'cost' && primaryCurrency ? costBreakdownQuery.refetch() : Promise.resolve(),
      chartMode === 'heatmap' && hasActiveScopeFilters
        ? filteredHeatmapQuery.refetch()
        : Promise.resolve(),
    ]);
  };

  const heatmapDailyRecords = hasActiveScopeFilters
    ? adaptTimelineBucketsToDailyRecords(filteredHeatmapQuery.data?.buckets ?? [])
    : unfilteredYearDailyRecords;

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
    primaryCurrency,
    selectedTrendIndex,
    selectedHeatmapCell,
    datePickerOpen,
    analyticsQuery,
    breakdownData:
      metric === 'cost' && primaryCurrency ? costBreakdownQuery.data : analyticsQuery.data,
    heatmapDailyRecords,
    isRefreshing,
    selectRange,
    shiftRange,
    selectMetric,
    setGroupBy,
    setChartMode: (next: FootprintChartMode) => {
      setChartMode(next);
      setSelectedTrendIndex(undefined);
      setSelectedHeatmapCell(undefined);
    },
    setSelectedTrendIndex,
    setSelectedHeatmapCell,
    setDatePickerOpen,
    toggleBucketScope,
    clearScope,
    refreshAnalytics,
  };
}
