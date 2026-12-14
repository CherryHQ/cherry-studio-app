import ChevronDownIcon from '@cherrystudio/app-icons/icons/chevron-down';
import {
  ActionMenu,
  Button,
  ContentState,
  Analytics,
  OptionPickerBottomSheet,
  Typography,
  ValueRow,
  Glyph,
} from '@cherrystudio/ui/components';
import { Inline, ContentStack } from '@cherrystudio/ui/layout';
import type { TFunction } from 'i18next';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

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
    <Analytics.Group>
      <Inline gap="item" justify="between">
        <Typography.Body emphasis="strong">{t('aiUsage.distribution')}</Typography.Body>
        <Button variant="ghost" size="inline" onPress={() => setGroupOpen(true)}>
          <Typography.Caption>{t(GROUP_LABELS[groupBy])}</Typography.Caption>
          <Glyph icon={ChevronDownIcon} size="caption" tone="muted" />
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
    </Analytics.Group>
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
    <Analytics.Ranking
      emptyLabel={t(data.stats.totals.recordCount === 0 ? 'aiUsage.noRecords' : 'aiUsage.unpriced')}
      items={buckets.map((bucket) => {
        const value = usageKnownMetricValue(bucket, metric);
        const label = usageGroupLabel(bucket, t);
        const percentage = percent(value);
        const amount = format(value);
        const action = t('aiUsage.viewRecords');
        return {
          id: usageGroupKey(bucket),
          label,
          value: amount,
          percentage,
          ratio: share(value),
          caption:
            bucket.groupBy === 'model' || bucket.groupBy === 'apiKey'
              ? bucket.providerName
              : undefined,
          accessibilityLabel: `${label}, ${amount}, ${action}`,
          columnAccessibilityLabel: `${label}, ${formatUsageNumber(value, locale, currency ? 4 : 0)}, ${percentage}, ${action}`,
          onPress: () => onSelect(bucket),
        };
      })}
    >
      {(metric === 'cost' ? data.stats.other.costRecordCount : data.stats.other.recordCount) > 0 ? (
        <ValueRow variant="overview" label={t('aiUsage.other')} value={format(other)} />
      ) : null}
    </Analytics.Ranking>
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
        <Glyph icon={ChevronDownIcon} size="caption" tone="muted" />
      </Button>
    </ActionMenu>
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
      series: Analytics.series.primary,
      children: [
        [t('chat.messageUsage.noCache'), c.noCacheTokens],
        [t('chat.messageUsage.cacheRead'), c.cacheReadTokens],
        [t('chat.messageUsage.cacheWrite'), c.cacheWriteTokens],
      ] as const,
    },
    {
      label: t('chat.messageUsage.output'),
      total: c.outputTokens,
      series: Analytics.series.secondary,
      children: [[t('aiUsage.reasoningSubset'), c.reasoningTokens]] as const,
    },
  ];
  return (
    <Analytics.Composition
      header={
        <Analytics.Heading
          title={t('aiUsage.tokenComposition')}
          info={{
            accessibilityLabel: t('aiUsage.compositionInfo'),
            text: t('aiUsage.compositionHint'),
          }}
        />
      }
      groups={groups.map((group) => ({
        label: group.label,
        series: group.series,
        value: format(group.total),
        accessibilityLabel: formatUsageNumber(isEmpty ? 0 : group.total, locale),
        rows: group.children.map(([label, value]) => ({
          label,
          value: format(value),
          accessibilityLabel: formatUsageNumber(isEmpty ? 0 : value, locale),
        })),
      }))}
      shares={[
        { series: Analytics.series.primary, value: parts.input },
        { series: Analytics.series.secondary, value: parts.output },
        { series: Analytics.series.unclassified, value: parts.unclassified },
      ]}
    >
      {parts.unclassified > 0 ? (
        <ValueRow
          variant="overview"
          label={t('aiUsage.unclassifiedTokens')}
          value={format(parts.unclassified)}
        />
      ) : null}
    </Analytics.Composition>
  );
}
