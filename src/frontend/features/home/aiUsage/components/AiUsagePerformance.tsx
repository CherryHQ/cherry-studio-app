import ChevronDownIcon from '@cherrystudio/app-icons/icons/chevron-down';
import InfoIcon from '@cherrystudio/app-icons/icons/info';
import {
  ActionMenu,
  Button,
  InfoPopover,
  TactilePressable,
  Typography,
} from '@cherrystudio/ui/components';
import { ContentStack, Inline } from '@cherrystudio/ui/layout';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';

import type {
  AiUsageRecordAnalyticsResponse,
  AiUsageRecordModelPerformance,
} from '@/shared/data/api/schemas/aiUsageRecords';

import { formatUsageNumber } from '../utils/aiUsageAnalytics';
import { SERIES_CLASSES } from './AiUsageBreakdown';

export const PERFORMANCE_LABELS = {
  timeFirstTokenMs: 'chat.messageUsage.firstToken',
  tokensPerSecond: 'chat.messageUsage.modelSpeed',
  timeCompletionMs: 'aiUsage.completion',
  timeThinkingMs: 'aiUsage.thinking',
} as const;

export function AiUsagePerformance({
  performance,
  models,
  locale,
  onSelect,
}: {
  performance: NonNullable<AiUsageRecordAnalyticsResponse['performance']>;
  models: AiUsageRecordModelPerformance[];
  locale: string;
  onSelect: (model: AiUsageRecordModelPerformance) => void;
}) {
  const { t } = useTranslation();
  const [statistic, setStatistic] = useState<'average' | 'median' | 'p95'>('median');
  const statisticLabels = {
    median: t('aiUsage.median'),
    p95: 'P95',
    average: t('aiUsage.average'),
  };
  const maximum = Math.max(0, ...models.map((model) => model[statistic] ?? 0));
  return (
    <ContentStack gap="section">
      <View className="gap-6 rounded-3xl bg-card p-5">
        <Inline gap="item" justify="between" wrap>
          <Typography.Body emphasis="strong">{t('aiUsage.responsePerformance')}</Typography.Body>
          <ActionMenu
            items={(['median', 'p95', 'average'] as const).map((value) => ({
              id: value,
              label: statisticLabels[value],
              checked: value === statistic,
              onPress: () => setStatistic(value),
            }))}
          >
            <Button
              accessibilityLabel={`${t('aiUsage.performance')}: ${statisticLabels[statistic]}`}
              size="sm"
              variant="ghost"
            >
              <Button.Label>{statisticLabels[statistic]}</Button.Label>
              <ChevronDownIcon className="size-3.5 text-muted-foreground" />
            </Button>
          </ActionMenu>
        </Inline>
        <Inline align="stretch" gap="section" wrap>
          {Object.entries(PERFORMANCE_LABELS).map(([metric, label]) => {
            const item = performance[metric as keyof typeof performance];
            const value = item[statistic];
            return (
              <View className="min-w-0 flex-1 basis-[40%] gap-2" key={metric}>
                <Typography.Caption>{t(label)}</Typography.Caption>
                <ContentStack gap="tight">
                  <Typography.Title format="numeric">
                    {formatUsageNumber(
                      value === null ? null : metric === 'tokensPerSecond' ? value : value / 1000,
                      locale,
                      2,
                    )}
                  </Typography.Title>
                  <Typography.Caption>
                    {metric === 'tokensPerSecond'
                      ? t('aiUsage.tokensPerSecondUnit')
                      : t('aiUsage.secondsUnit')}
                  </Typography.Caption>
                </ContentStack>
                <Typography.Caption>
                  {t('aiUsage.samples', { value: formatUsageNumber(item.sampleCount, locale) })}
                </Typography.Caption>
              </View>
            );
          })}
        </Inline>
      </View>
      <View className="gap-5 px-1">
        <Inline gap="item" justify="between">
          <Typography.Body emphasis="strong">{t('chat.messageUsage.firstToken')}</Typography.Body>
          <InfoPopover
            accessibilityLabel={t('aiUsage.performanceInfo')}
            text={t('aiUsage.performanceInfoDescription')}
          >
            <View className="size-8 items-center justify-center">
              <InfoIcon className="size-4 text-muted-foreground" />
            </View>
          </InfoPopover>
        </Inline>
        {models.map((model, index) => {
          const value = model[statistic];
          return (
            <TactilePressable
              key={JSON.stringify([model.providerId, model.modelId])}
              accessibilityRole="button"
              accessibilityLabel={`${model.modelId ?? t('aiUsage.unknownModel')}, ${t('aiUsage.viewRecords')}`}
              contentClassName="gap-2"
              onPress={() => onSelect(model)}
            >
              <Inline align="baseline" gap="item" justify="between">
                <Typography.Compact emphasis="medium" fit="remaining" numberOfLines={2}>
                  {model.modelId ?? t('aiUsage.unknownModel')}
                </Typography.Compact>
                <Typography.Caption>
                  {formatUsageNumber(value === null ? null : value / 1000, locale, 2)}{' '}
                  {t('aiUsage.secondsUnit')}
                </Typography.Caption>
              </Inline>
              <Inline align="stretch" gap="compact" justify="between" wrap>
                <Typography.Caption fit="shrink">
                  {model.providerName ?? model.providerId ?? t('aiUsage.unknownProvider')}
                </Typography.Caption>
                <Typography.Caption>
                  {t('aiUsage.samples', { value: formatUsageNumber(model.sampleCount, locale) })}
                </Typography.Caption>
              </Inline>
              <View className="h-1 overflow-hidden rounded-full bg-secondary">
                <View
                  className={`h-full rounded-full ${SERIES_CLASSES[index % SERIES_CLASSES.length]}`}
                  style={{
                    width: `${maximum > 0 && value !== null ? (value / maximum) * 100 : 0}%`,
                  }}
                />
              </View>
            </TactilePressable>
          );
        })}
        {models.length === 0 ? (
          <View
            className="gap-6 py-4"
            accessible
            accessibilityLabel={t('aiUsage.samples', { value: formatUsageNumber(0, locale) })}
          >
            {[0, 1, 2].map((index) => (
              <View key={index} className="h-1 rounded-full bg-secondary" />
            ))}
          </View>
        ) : null}
      </View>
    </ContentStack>
  );
}
