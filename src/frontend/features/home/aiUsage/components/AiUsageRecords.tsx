import {
  ActionMenu,
  Button,
  ContentState,
  Section,
  SearchField,
  Typography,
  ValueRow,
  Analytics,
} from '@cherrystudio/ui/components';
import { ContentStack, avatarMetrics } from '@cherrystudio/ui/layout';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { AiUsageDetail } from '@/frontend/components/AiUsageDetail';
import { ModelAvatar } from '@/frontend/components/Avatar';
import { useInfiniteQuery, useQuery } from '@/frontend/data';
import { formatAiUsageCost } from '@/frontend/utils/aiUsage';
import type { AiUsageRecordFilters } from '@/shared/data/api/schemas/aiUsageRecords';
import {
  type AiUsageRecordEntry,
  getAiUsageRecordTotalTokens,
} from '@/shared/data/types/aiUsageRecord';
import { type Currency, UNIQUE_MODEL_ID_SEPARATOR } from '@/shared/data/types/model';
import { getAiUsageRecordTokensPerSecond } from '@/shared/utils/aiUsage';

import { formatUsageDate, formatUsageNumber, type UsageRange } from '../utils/aiUsageAnalytics';

type RecordSort = { field: 'createdAt' | 'totalTokens' } | { field: 'cost'; currency: Currency };

const SORT_LABELS = {
  createdAt: 'aiUsage.sortRecent',
  totalTokens: 'aiUsage.sortMostTokens',
  cost: 'aiUsage.sortHighestCost',
} as const;

export const MODALITY_LABELS = {
  language: 'settings.provider.models.classification.text',
  image: 'settings.provider.models.classification.image',
  embedding: 'settings.provider.models.classification.embedding',
  rerank: 'settings.provider.models.classification.rerank',
} as const;

export function AiUsageRecords({
  range,
  filters,
  costCurrency,
  locale,
  scopeLabel,
  searchDraft,
  onSearchDraftChange,
  onSearch,
}: {
  range: UsageRange;
  filters: AiUsageRecordFilters;
  costCurrency?: Currency;
  locale: string;
  scopeLabel?: string;
  searchDraft: string;
  onSearchDraftChange: (value: string) => void;
  onSearch: (value: string) => void;
}) {
  const { t } = useTranslation();

  const [sort, setSort] = useState<RecordSort>({ field: 'createdAt' });
  const pricingQuery = useQuery('/ai-usage-records/analytics', {
    query: {
      ...filters,
      from: range.from,
      to: range.to,
      groupBy: 'model',
      metric: 'tokens',
      limit: 1,
      includePerformance: false,
    },
  });
  const currencies = costCurrency
    ? [costCurrency]
    : (pricingQuery.data?.timeline.costTotals.map((item) => item.currency) ?? []);
  const sortBy =
    sort.field === 'cost' && pricingQuery.data && !currencies.includes(sort.currency)
      ? 'createdAt'
      : sort.field;
  const currency = sortBy === 'cost' && sort.field === 'cost' ? sort.currency : undefined;
  const sortLabel = t(SORT_LABELS[sortBy], { currency });
  const [selected, setSelected] = useState<AiUsageRecordEntry>();
  const query = useInfiniteQuery('/ai-usage-records', {
    limit: 50,
    query: {
      ...filters,
      from: range.from,
      to: range.to,
      sortBy,
      sortOrder: 'desc',
      costCurrency: costCurrency ?? currency,
    },
  });
  const items = useMemo(() => query.pages.flatMap((page) => page.items), [query.pages]);
  const rowFormat = useMemo(() => ({ sortBy, currency, locale }), [sortBy, currency, locale]);
  const dateFormatter = useMemo(
    () =>
      new Intl.DateTimeFormat(locale, {
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      }),
    [locale],
  );
  return (
    <>
      <Analytics.Records
        identity={JSON.stringify([range, filters, costCurrency, sortBy, currency])}
        data={items}
        extraData={rowFormat}
        keyExtractor={(item) => item.id}
        refreshing={query.isRefreshing && !query.isLoadingMore}
        onRefresh={() => void Promise.all([query.refresh(), pricingQuery.refetch()])}
        onEndReached={() => void query.loadNext()}
        ListHeaderComponent={
          <Analytics.RecordHeader>
            <Typography.Caption>
              {range.period === 'all'
                ? t('aiUsage.periodAll')
                : `${formatUsageDate(range.from, locale)} – ${formatUsageDate(range.to, locale)}`}
              {scopeLabel ? ` · ${scopeLabel}` : null}
              {costCurrency ? ` · ${costCurrency}` : null}
            </Typography.Caption>
            <SearchField
              accessibilityLabel={t('aiUsage.search')}
              placeholder={t('aiUsage.search')}
              clearAccessibilityLabel={t('common.clear')}
              value={searchDraft}
              onChangeText={(value) => onSearchDraftChange(value.slice(0, 200))}
              onSubmitEditing={() => onSearch(searchDraft)}
              onClear={() => onSearch('')}
            />
            <Section.Header
              title={t('aiUsage.recordCount', {
                value: formatUsageNumber(query.pages[0]?.total ?? 0, locale),
              })}
            >
              <ActionMenu
                items={[
                  ...(['createdAt', 'totalTokens'] as const).map((field) => ({
                    id: field,
                    label: t(SORT_LABELS[field]),
                    checked: field === sortBy,
                    onPress: () => setSort({ field }),
                  })),
                  ...currencies.map((value) => ({
                    id: `cost-${value}`,
                    label: t('aiUsage.sortHighestCost', { currency: value }),
                    checked: sortBy === 'cost' && currency === value,
                    onPress: () => setSort({ field: 'cost', currency: value }),
                  })),
                ]}
              >
                <Button size="sm" variant="ghost">
                  {sortLabel}
                </Button>
              </ActionMenu>
            </Section.Header>
          </Analytics.RecordHeader>
        }
        ListEmptyComponent={
          query.isLoading ? (
            <ContentState.Loading title={t('aiUsage.loading')} />
          ) : query.error ? (
            <ContentState.Error
              title={t('aiUsage.loadError')}
              primaryAction={{ children: t('aiUsage.retry'), onPress: () => void query.refresh() }}
            />
          ) : (
            <ContentState.Empty title={t('aiUsage.noRecords')} />
          )
        }
        ListFooterComponent={
          items.length > 0 ? (
            <Analytics.RecordFooter>
              {query.error ? (
                <ContentState.Error
                  title={t('aiUsage.loadError')}
                  primaryAction={{
                    children: t('aiUsage.retry'),
                    onPress: () => void (query.hasNext ? query.loadNext() : query.refresh()),
                  }}
                />
              ) : query.hasNext ? (
                <Button
                  loading={query.isLoadingMore}
                  variant="ghost"
                  onPress={() => void query.loadNext()}
                >
                  {t('aiUsage.showMore')}
                </Button>
              ) : null}
            </Analytics.RecordFooter>
          ) : undefined
        }
        renderItem={({ item }) => {
          const totalTokens = getAiUsageRecordTotalTokens(item);
          const value =
            sortBy === 'cost'
              ? item.cost !== null && item.costCurrency
                ? formatAiUsageCost(item.cost, item.costCurrency, locale)
                : '—'
              : formatUsageNumber(totalTokens, locale);
          const unit = currency ?? t('aiUsage.tokens');
          const summary = [
            sortBy === 'cost'
              ? totalTokens === null
                ? undefined
                : `${formatUsageNumber(totalTokens, locale)} ${t('aiUsage.tokens')}`
              : item.cost !== null && item.costCurrency
                ? formatAiUsageCost(item.cost, item.costCurrency, locale)
                : undefined,
            item.timeCompletionMs !== null
              ? `${formatUsageNumber(item.timeCompletionMs / 1000, locale, 2)} ${t('aiUsage.secondsUnit')}`
              : undefined,
          ]
            .filter(Boolean)
            .join(' · ');
          return (
            <Analytics.RecordRow
              accessibilityLabel={`${item.modelName || item.modelId || t('aiUsage.unknownModel')}, ${t('aiUsage.viewDetails')}`}
              onPress={() => setSelected(item)}
              leading={
                <ModelAvatar
                  model={recordModel(item, t('aiUsage.unknownModel'))}
                  size={avatarMetrics.record}
                />
              }
              title={item.modelName || item.modelId || t('aiUsage.unknownModel')}
              subtitle={item.providerName || item.providerId || t('aiUsage.unknownProvider')}
              date={dateFormatter.format(new Date(item.createdAt))}
              value={value}
              unit={unit}
              summary={summary}
              note={item.recordKind === 'legacy-aggregate' ? t('aiUsage.legacy') : undefined}
            />
          );
        }}
      />
      {selected ? (
        <AiUsageRecordDetail
          entry={selected}
          locale={locale}
          onClose={() => setSelected(undefined)}
        />
      ) : null}
    </>
  );
}

function AiUsageRecordDetail({
  entry,
  locale,
  onClose,
}: {
  entry: AiUsageRecordEntry;
  locale: string;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [metadataOpen, setMetadataOpen] = useState(false);
  const costLabels = {
    input: 'chat.messageUsage.input',
    output: 'chat.messageUsage.output',
    cacheRead: 'chat.messageUsage.cacheRead',
    cacheWrite: 'chat.messageUsage.cacheWrite',
    image: 'aiUsage.images',
  } as const;
  return (
    <AiUsageDetail
      model={recordModel(entry, t('aiUsage.unknownModel'))}
      providerName={entry.providerName || entry.providerId || t('aiUsage.unknownProvider')}
      createdAt={entry.createdAt}
      onClose={onClose}
      title={t('aiUsage.recordDetail')}
      detail={{
        totalTokens: getAiUsageRecordTotalTokens(entry) ?? undefined,
        inputTokens: entry.inputTokens ?? undefined,
        outputTokens: entry.outputTokens ?? undefined,
        reasoningTokens: entry.reasoningTokens ?? undefined,
        noCacheTokens: entry.noCacheTokens ?? undefined,
        cacheReadTokens: entry.cacheReadTokens ?? undefined,
        cacheWriteTokens: entry.cacheWriteTokens ?? undefined,
        imageCount: entry.imageCount ?? undefined,
        requestCount: entry.requestCount,
        durationMs: entry.timeCompletionMs ?? undefined,
        firstTokenMs: entry.timeFirstTokenMs ?? undefined,
        thinkingMs: entry.timeThinkingMs ?? undefined,
        modelTokensPerSecond: getAiUsageRecordTokensPerSecond(entry) ?? undefined,
        costs:
          entry.cost !== null && entry.costCurrency
            ? [
                {
                  currency: entry.costCurrency,
                  amount: entry.cost,
                  providerReportedRequestCount:
                    entry.costSource === 'provider' ? entry.requestCount : 0,
                  computedRequestCount: entry.costSource === 'computed' ? entry.requestCount : 0,
                },
              ]
            : [],
      }}
      costDetails={
        entry.costBreakdown && entry.costCurrency ? (
          <ContentStack gap="compact">
            {(Object.keys(costLabels) as (keyof typeof costLabels)[]).map((key) => {
              const value = entry.costBreakdown?.[key];
              return value === undefined ? null : (
                <ValueRow
                  selectable
                  variant="detail"
                  key={key}
                  label={t(costLabels[key])}
                  value={formatAiUsageCost(value, entry.costCurrency!, locale)}
                />
              );
            })}
          </ContentStack>
        ) : null
      }
    >
      {entry.recordKind === 'legacy-aggregate' ? (
        <Typography.Caption>{t('aiUsage.legacyHint')}</Typography.Caption>
      ) : null}
      <ContentStack gap="group">
        <Analytics.DisclosureRow
          expanded={metadataOpen}
          onPress={() => setMetadataOpen(!metadataOpen)}
        >
          {t('common.more')}
        </Analytics.DisclosureRow>
        {metadataOpen ? (
          <ContentStack gap="group">
            {entry.modelId ? (
              <ValueRow
                selectable
                variant="detail"
                label={t('aiUsage.modelId')}
                value={entry.modelId}
              />
            ) : null}
            <ValueRow
              selectable
              variant="detail"
              label={t('aiUsage.source')}
              value={entry.sourceName || entry.sourceId || t('aiUsage.unknown')}
            />
            <ValueRow
              selectable
              variant="detail"
              label={t('aiUsage.modality')}
              value={t(MODALITY_LABELS[entry.modality])}
            />
            <ValueRow
              selectable
              variant="detail"
              label={t('settings.provider.apiService.apiKey')}
              value={
                [entry.apiKeyLabel, entry.apiKeyMasked].filter(Boolean).join(' · ') ||
                entry.authMethod ||
                t('aiUsage.unknown')
              }
            />
            <ValueRow
              selectable
              variant="detail"
              label={t('chat.messageUsage.message')}
              value={entry.messageId || t('aiUsage.noConversation')}
            />
          </ContentStack>
        ) : null}
      </ContentStack>
    </AiUsageDetail>
  );
}

function recordModel(entry: AiUsageRecordEntry, unknownModel: string) {
  return {
    id: `${entry.providerId ?? ''}${UNIQUE_MODEL_ID_SEPARATOR}${entry.modelId || entry.id}` as const,
    modelId: entry.modelId || '',
    name: entry.modelName || entry.modelId || unknownModel,
    providerId: entry.providerId || '',
  };
}
