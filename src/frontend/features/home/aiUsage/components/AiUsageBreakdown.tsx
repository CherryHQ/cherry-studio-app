import ChevronDownIcon from '@cherrystudio/app-icons/icons/chevron-down';
import ChevronRightIcon from '@cherrystudio/app-icons/icons/chevron-right';
import InfoIcon from '@cherrystudio/app-icons/icons/info';
import {
  ActionMenu,
  Button,
  ContentState,
  InfoPopover,
  OptionPickerBottomSheet,
  TactilePressable,
  Typography,
} from '@cherrystudio/ui/components';
import { Inline, ContentStack } from '@cherrystudio/ui/layout';
import type { TFunction } from 'i18next';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Text, View } from 'react-native';

import { useQuery } from '@/frontend/data';
import { formatCompactNumber } from '@/frontend/utils/compactNumber';
import type {
  AiUsageRecordAnalyticsResponse,
  AiUsageRecordFilters,
  AiUsageRecordGroupBy,
  AiUsageRecordMetric,
  AiUsageRecordStatsBucket,
  AiUsageRecordStatsGroupIdentity,
} from '@/shared/data/api/schemas/aiUsageRecords';
import type { Currency } from '@/shared/data/types/model';

import {
  formatUsageCost,
  formatUsageNumber,
  usageGroupKey,
  usageKnownMetricValue,
  usageMetricValue,
  usageTokenParts,
  type UsageRange,
} from '../utils/aiUsageAnalytics';

export const SERIES_CLASSES = [
  'bg-chart-1',
  'bg-chart-2',
  'bg-chart-3',
  'bg-chart-4',
  'bg-chart-5',
] as const;
export const GROUP_LABELS = {
  model: 'chat.messageUsage.model',
  provider: 'chat.messageUsage.provider',
  source: 'aiUsage.source',
  apiKey: 'settings.provider.apiService.apiKey',
} as const;

export function usageGroupLabel(bucket: AiUsageRecordStatsGroupIdentity, t: TFunction): string {
  switch (bucket.groupBy) {
    case 'model':
      return bucket.modelId || t('aiUsage.unknownModel');
    case 'provider':
      return bucket.providerName || bucket.providerId || t('aiUsage.unknownProvider');
    case 'source':
      return bucket.sourceName || bucket.sourceId || t('aiUsage.unknown');
    case 'apiKey':
      return (
        [bucket.apiKeyLabel, bucket.apiKeyMasked].filter(Boolean).join(' · ') ||
        bucket.authMethod ||
        t('aiUsage.unknown')
      );
  }
}

export function AiUsageBreakdown({
  data,
  groupBy,
  metric,
  range,
  filters,
  locale,
  onGroupChange,
  onMetricChange,
  onSelect,
}: {
  data: AiUsageRecordAnalyticsResponse;
  groupBy: AiUsageRecordGroupBy;
  metric: AiUsageRecordMetric;
  range: UsageRange;
  filters: AiUsageRecordFilters;
  locale: string;
  onGroupChange: (group: AiUsageRecordGroupBy) => void;
  onMetricChange: (metric: AiUsageRecordMetric) => void;
  onSelect: (bucket: AiUsageRecordStatsBucket) => void;
}) {
  const { t } = useTranslation();
  const [groupOpen, setGroupOpen] = useState(false);
  return (
    <View className="gap-5 px-1">
      <Inline gap="item" justify="between">
        <Typography.Body emphasis="strong">{t('aiUsage.distribution')}</Typography.Body>
        <Button variant="ghost" size="inline" onPress={() => setGroupOpen(true)}>
          <Typography.Caption>{t(GROUP_LABELS[groupBy])}</Typography.Caption>
          <ChevronDownIcon className="size-3.5 text-muted-foreground" />
        </Button>
      </Inline>
      <ContentStack align="end">
        <AiUsageMetricSelect metric={metric} onChange={onMetricChange} />
      </ContentStack>
      {metric === 'cost' && data.timeline.costTotals.length > 0 ? (
        data.timeline.costTotals.map(({ currency }) => (
          <AiUsageCurrencyBreakdown
            key={currency}
            range={range}
            filters={filters}
            groupBy={groupBy}
            currency={currency}
            locale={locale}
            onSelect={onSelect}
          />
        ))
      ) : (
        <AiUsageRanking data={data} metric={metric} locale={locale} onSelect={onSelect} />
      )}
      {groupOpen ? (
        <OptionPickerBottomSheet
          open
          size="compact"
          title={t('aiUsage.distribution')}
          onClose={() => setGroupOpen(false)}
          selectedValue={groupBy}
          onValueChange={onGroupChange}
          options={(Object.keys(GROUP_LABELS) as AiUsageRecordGroupBy[]).map((value) => ({
            value,
            label: t(GROUP_LABELS[value]),
          }))}
        />
      ) : null}
    </View>
  );
}

function AiUsageCurrencyBreakdown({
  range,
  filters,
  groupBy,
  currency,
  locale,
  onSelect,
}: {
  range: UsageRange;
  filters: AiUsageRecordFilters;
  groupBy: AiUsageRecordGroupBy;
  currency: Currency;
  locale: string;
  onSelect: (bucket: AiUsageRecordStatsBucket) => void;
}) {
  const { t } = useTranslation();
  const query = useQuery('/ai-usage-records/analytics', {
    query: {
      ...filters,
      from: range.from,
      to: range.to,
      groupBy,
      metric: 'cost',
      currency,
      limit: 10,
    },
  });
  return (
    <ContentStack gap="compact">
      <Typography.Caption>{currency}</Typography.Caption>
      {query.isLoading ? (
        <ContentState.Loading title={t('aiUsage.loading')} />
      ) : query.isError ? (
        <ContentState.Error
          title={t('aiUsage.loadError')}
          primaryAction={{ children: t('aiUsage.retry'), onPress: () => void query.refetch() }}
        />
      ) : query.data ? (
        <AiUsageRanking
          data={query.data}
          metric="cost"
          currency={currency}
          locale={locale}
          onSelect={onSelect}
        />
      ) : null}
    </ContentStack>
  );
}

function AiUsageRanking({
  data,
  metric,
  currency,
  locale,
  onSelect,
}: {
  data: AiUsageRecordAnalyticsResponse;
  metric: AiUsageRecordMetric;
  currency?: Currency;
  locale: string;
  onSelect: (bucket: AiUsageRecordStatsBucket) => void;
}) {
  const { t } = useTranslation();
  const total = usageMetricValue(data.stats.totals, metric);
  const format = (value: number | null) =>
    value === null
      ? '—'
      : currency
        ? formatUsageCost(value, currency, locale, 'narrowSymbol')
        : formatCompactNumber(value);
  const buckets = data.stats.buckets.filter(
    (bucket) => metric !== 'cost' || bucket.costRecordCount > 0,
  );
  const share = (value: number | null) =>
    total > 0 && value !== null ? Math.min(1, value / total) : 0;
  const percent = (value: number | null) =>
    value === null
      ? '—'
      : new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 1 }).format(
          share(value),
        );
  const other = usageKnownMetricValue(data.stats.other, metric);
  return (
    <ContentStack gap="section">
      {buckets.length === 0 ? (
        <View
          className="flex-row justify-around py-6"
          accessible
          accessibilityLabel={t(
            data.stats.totals.recordCount === 0 ? 'aiUsage.noRecords' : 'aiUsage.unpriced',
          )}
        >
          {[0, 1, 2].map((index) => (
            <View key={index} className="h-24 w-9 rounded-xl bg-secondary" />
          ))}
        </View>
      ) : null}
      <Inline align="stretch" gap="item">
        {buckets.slice(0, 3).map((bucket, index) => {
          const value = usageKnownMetricValue(bucket, metric);
          const label = usageGroupLabel(bucket, t);
          return (
            <TactilePressable
              key={usageGroupKey(bucket)}
              accessibilityRole="button"
              accessibilityLabel={`${label}, ${formatUsageNumber(value, locale, currency ? 4 : 0)}, ${percent(value)}, ${t('aiUsage.viewRecords')}`}
              className="min-w-0 flex-1"
              contentClassName="items-center gap-2"
              onPress={() => onSelect(bucket)}
            >
              <Typography.SectionTitle format="numeric">{percent(value)}</Typography.SectionTitle>
              <View className="h-24 w-9 justify-end overflow-hidden rounded-xl bg-secondary">
                <View
                  className={`w-full rounded-t-sm ${SERIES_CLASSES[index]}`}
                  style={{ height: `${share(value) * 100}%` }}
                />
              </View>
              <Typography.Caption align="center" emphasis="medium" tone="default" numberOfLines={2}>
                {label}
              </Typography.Caption>
              {(bucket.groupBy === 'model' || bucket.groupBy === 'apiKey') &&
              bucket.providerName ? (
                <Typography.Caption align="center" numberOfLines={1}>
                  {bucket.providerName}
                </Typography.Caption>
              ) : null}
              <Typography.Caption align="center">{format(value)}</Typography.Caption>
            </TactilePressable>
          );
        })}
      </Inline>
      {buckets.slice(3).map((bucket, index) => {
        const value = usageKnownMetricValue(bucket, metric);
        const label = usageGroupLabel(bucket, t);
        return (
          <TactilePressable
            key={usageGroupKey(bucket)}
            accessibilityRole="button"
            accessibilityLabel={`${label}, ${format(value)}, ${t('aiUsage.viewRecords')}`}
            contentClassName="gap-2"
            onPress={() => onSelect(bucket)}
          >
            <Inline gap="item" justify="between">
              <Typography.Compact fit="remaining" numberOfLines={2}>
                {label}
              </Typography.Compact>
              <Typography.Caption>{format(value)}</Typography.Caption>
              <ChevronRightIcon className="size-4 text-muted-foreground" />
            </Inline>
            {(bucket.groupBy === 'model' || bucket.groupBy === 'apiKey') && bucket.providerName ? (
              <Typography.Caption numberOfLines={1}>{bucket.providerName}</Typography.Caption>
            ) : null}
            <View className="h-1 overflow-hidden rounded-full bg-secondary">
              <View
                className={`h-full rounded-full ${SERIES_CLASSES[(index + 3) % SERIES_CLASSES.length]}`}
                style={{ width: `${share(value) * 100}%` }}
              />
            </View>
          </TactilePressable>
        );
      })}
      {(metric === 'cost' ? data.stats.other.costRecordCount : data.stats.other.recordCount) > 0 ? (
        <AiUsageValueRow label={t('aiUsage.other')} value={format(other)} />
      ) : null}
    </ContentStack>
  );
}

export function AiUsageMetricSelect({
  metric,
  onChange,
}: {
  metric: AiUsageRecordMetric;
  onChange: (metric: AiUsageRecordMetric) => void;
}) {
  const { t } = useTranslation();
  const labels = {
    tokens: t('aiUsage.tokens'),
    cost: t('aiUsage.cost'),
    requests: t('aiUsage.calls'),
  };
  return (
    <ActionMenu
      items={(['tokens', 'cost', 'requests'] as const).map((value) => ({
        id: value,
        label: labels[value],
        checked: value === metric,
        onPress: () => onChange(value),
      }))}
    >
      <Button
        accessibilityLabel={`${t('aiUsage.metric')}: ${labels[metric]}`}
        size="sm"
        variant="ghost"
      >
        <Button.Label>{labels[metric]}</Button.Label>
        <ChevronDownIcon className="size-3.5 text-muted-foreground" />
      </Button>
    </ActionMenu>
  );
}

export function AiUsageValueRow({ label, value }: { label: string; value: string }) {
  return (
    <View className="flex-row justify-between gap-4 py-2">
      <Text className="flex-1 text-muted-foreground text-sm">{label}</Text>
      <Text className="max-w-[60%] text-right font-medium text-foreground text-sm tabular-nums">
        {value}
      </Text>
    </View>
  );
}

export function AiUsageComposition({
  data,
  locale,
}: {
  data: AiUsageRecordAnalyticsResponse;
  locale: string;
}) {
  const { t } = useTranslation();
  const c = data.composition;
  const isEmpty = data.stats.totals.recordCount === 0;
  const parts = usageTokenParts(c.totalTokens, c.inputTokens ?? 0, c.outputTokens ?? 0);
  const format = (value: number | null) =>
    isEmpty ? '0' : value === null ? '—' : formatCompactNumber(value);
  const groups = [
    {
      label: t('chat.messageUsage.input'),
      total: c.inputTokens,
      color: 'bg-chart-1',
      children: [
        [t('chat.messageUsage.noCache'), c.noCacheTokens],
        [t('chat.messageUsage.cacheRead'), c.cacheReadTokens],
        [t('chat.messageUsage.cacheWrite'), c.cacheWriteTokens],
      ] as const,
    },
    {
      label: t('chat.messageUsage.output'),
      total: c.outputTokens,
      color: 'bg-chart-2',
      children: [[t('aiUsage.reasoningSubset'), c.reasoningTokens]] as const,
    },
  ];
  return (
    <View className="gap-5 rounded-3xl bg-card p-5">
      <Inline gap="item" justify="between">
        <Typography.Body emphasis="strong">{t('aiUsage.tokenComposition')}</Typography.Body>
        <InfoPopover
          accessibilityLabel={t('aiUsage.compositionInfo')}
          text={t('aiUsage.compositionHint')}
        >
          <View className="size-8 items-center justify-center">
            <InfoIcon className="size-4 text-muted-foreground" />
          </View>
        </InfoPopover>
      </Inline>
      <Inline align="stretch" gap="section">
        {groups.map((group) => (
          <ContentStack key={group.label} gap="tight" size="remaining">
            <Inline gap="snug">
              <View className={`size-1.5 rounded-full ${group.color}`} />
              <Typography.Caption fit="shrink">{group.label}</Typography.Caption>
            </Inline>
            <Typography.Title
              format="numeric"
              accessibilityLabel={formatUsageNumber(isEmpty ? 0 : group.total, locale)}
            >
              {format(group.total)}
            </Typography.Title>
          </ContentStack>
        ))}
      </Inline>
      <View
        className="h-2.5 flex-row gap-0.5 overflow-hidden rounded-full bg-secondary"
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      >
        {parts.input > 0 ? <View className="bg-chart-1" style={{ flex: parts.input }} /> : null}
        {parts.output > 0 ? <View className="bg-chart-2" style={{ flex: parts.output }} /> : null}
        {parts.unclassified > 0 ? (
          <View className="bg-chart-5" style={{ flex: parts.unclassified }} />
        ) : null}
      </View>
      <Inline align="stretch" gap="section">
        {groups.map((group) => (
          <ContentStack key={group.label} gap="item" size="remaining">
            {group.children.map(([label, value]) => (
              <Inline key={label} align="baseline" gap="tight" justify="between" wrap>
                <Typography.Caption fit="shrink">{label}</Typography.Caption>
                <Typography.Caption
                  tone="default"
                  accessibilityLabel={formatUsageNumber(isEmpty ? 0 : value, locale)}
                >
                  {format(value)}
                </Typography.Caption>
              </Inline>
            ))}
          </ContentStack>
        ))}
      </Inline>
      {parts.unclassified > 0 ? (
        <AiUsageValueRow
          label={t('aiUsage.unclassifiedTokens')}
          value={format(parts.unclassified)}
        />
      ) : null}
    </View>
  );
}
