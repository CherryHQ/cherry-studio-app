import ChevronDownIcon from '@cherrystudio/app-icons/icons/chevron-down';
import ChevronRightIcon from '@cherrystudio/app-icons/icons/chevron-right';
import {
  ActionMenu,
  Button,
  ContentState,
  Section,
  SearchField,
  TactilePressable,
  Typography,
  ValueRow,
  Glyph,
} from '@cherrystudio/ui/components';
import { layoutSpacing, ContentStack, Inline } from '@cherrystudio/ui/layout';
import { LegendList, type LegendListRef } from '@legendapp/list/react-native';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AiUsageDetail } from '@/frontend/components/AiUsageDetail';
import { ModelAvatar } from '@/frontend/components/Avatar';
import { useInfiniteQuery, useQuery } from '@/frontend/data';
import { useResetScrollOnChange } from '@/frontend/hooks/useResetScrollOnChange';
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
  const insets = useSafeAreaInsets();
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
  const listRef = useResetScrollOnChange<LegendListRef>(
    JSON.stringify([range, filters, costCurrency, sortBy, currency]),
  );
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
      <LegendList
        ref={listRef}
        data={items}
        extraData={rowFormat}
        recycleItems
        keyExtractor={(item) => item.id}
        ItemSeparatorComponent={RecordSeparator}
        contentContainerStyle={{
          paddingHorizontal: layoutSpacing.sheetGutter,
          paddingBottom: insets.bottom + layoutSpacing.listBottomPadding,
          flexGrow: 1,
        }}
        keyboardShouldPersistTaps="handled"
        refreshing={query.isRefreshing && !query.isLoadingMore}
        onRefresh={() => void Promise.all([query.refresh(), pricingQuery.refetch()])}
        onEndReached={() => void query.loadNext()}
        onEndReachedThreshold={0.3}
        ListHeaderComponent={
          <View className="gap-3 pb-3">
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
          </View>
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
            <View className="py-4">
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
            </View>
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
          const unit = sortBy === 'cost' ? currency : t('aiUsage.tokens');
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
            <TactilePressable
              accessibilityRole="button"
              accessibilityLabel={`${item.modelName || item.modelId || t('aiUsage.unknownModel')}, ${t('aiUsage.viewDetails')}`}
              onPress={() => setSelected(item)}
            >
              <View className="flex-row items-start gap-3 py-4">
                <ModelAvatar model={recordModel(item, t('aiUsage.unknownModel'))} size={28} />
                <ContentStack gap="item" size="remaining">
                  <ContentStack gap="detail">
                    <Inline align="baseline" gap="item">
                      <Typography.Compact emphasis="medium" fit="remaining" numberOfLines={2}>
                        {item.modelName || item.modelId || t('aiUsage.unknownModel')}
                      </Typography.Compact>
                      <Text
                        adjustsFontSizeToFit
                        className="max-w-[45%] font-medium text-foreground text-xl tabular-nums"
                        minimumFontScale={0.6}
                        numberOfLines={1}
                      >
                        {value}
                      </Text>
                    </Inline>
                    <Inline align="baseline" gap="item">
                      <Typography.Caption fit="remaining" numberOfLines={1}>
                        {item.providerName || item.providerId || t('aiUsage.unknownProvider')}
                      </Typography.Caption>
                      <Text className="max-w-[45%] text-right text-muted-foreground text-xs">
                        {unit}
                      </Text>
                    </Inline>
                  </ContentStack>
                  <Inline align="baseline" gap="item">
                    <Typography.Caption fit="remaining" format="code">
                      {dateFormatter.format(new Date(item.createdAt))}
                    </Typography.Caption>
                    <Text className="max-w-[60%] shrink text-right text-muted-foreground text-xs tabular-nums">
                      {summary}
                    </Text>
                  </Inline>
                  {item.recordKind === 'legacy-aggregate' ? (
                    <Typography.Caption>{t('aiUsage.legacy')}</Typography.Caption>
                  ) : null}
                </ContentStack>
                <View className="self-center">
                  <Glyph icon={ChevronRightIcon} size="caption" tone="muted" />
                </View>
              </View>
            </TactilePressable>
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
        <TactilePressable
          accessibilityRole="button"
          accessibilityState={{ expanded: metadataOpen }}
          contentClassName="min-h-11 flex-row items-center justify-between gap-3"
          onPress={() => setMetadataOpen(!metadataOpen)}
        >
          <Typography.Compact emphasis="medium">{t('common.more')}</Typography.Compact>
          <ChevronDownIcon
            className={`size-4 text-muted-foreground ${metadataOpen ? 'rotate-180' : ''}`}
          />
        </TactilePressable>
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

function RecordSeparator() {
  return <View className="border-t border-border-subtle" />;
}
