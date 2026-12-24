import ChevronDownIcon from '@cherrystudio/app-icons/icons/chevron-down';
import { ActionMenu, Button, Analytics, Typography, Glyph } from '@cherrystudio/ui/components';
import { ContentStack, Inline } from '@cherrystudio/ui/layout';
import { useState } from 'react';

import { useI18n, type LocaleFormat } from '@/frontend/i18n';
import type {
  AiUsageRecordAnalyticsResponse,
  AiUsageRecordModelPerformance,
} from '@/shared/data/api/schemas/aiUsageRecords';

import { formatUsageNumber } from '../utils/aiUsageAnalytics';

export const PERFORMANCE_LABELS = {
  timeFirstTokenMs: 'chat.messageUsage.firstToken',
  tokensPerSecond: 'chat.messageUsage.modelSpeed',
  timeCompletionMs: 'aiUsage.completion',
  timeThinkingMs: 'aiUsage.thinking',
} as const;

export function AiUsagePerformance({
  performance,
  models,
  format,
  onSelect,
}: {
  performance: NonNullable<AiUsageRecordAnalyticsResponse['performance']>;
  models: AiUsageRecordModelPerformance[];
  format: LocaleFormat;
  onSelect: (model: AiUsageRecordModelPerformance) => void;
}) {
  const { t } = useI18n();
  const [statistic, setStatistic] = useState<'average' | 'median' | 'p95'>('median');
  const statisticLabels = {
    median: t('aiUsage.median'),
    p95: 'P95',
    average: t('aiUsage.average'),
  };
  const maximum = Math.max(0, ...models.map((model) => model[statistic] ?? 0));
  return (
    <ContentStack gap="section">
      <Analytics.Metrics
        header={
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
                <Glyph icon={ChevronDownIcon} size="caption" tone="muted" />
              </Button>
            </ActionMenu>
          </Inline>
        }
        items={Object.entries(PERFORMANCE_LABELS).map(([metric, label]) => {
          const item = performance[metric as keyof typeof performance];
          const value = item[statistic];
          return {
            id: metric,
            label: t(label),
            value: formatUsageNumber(
              value === null ? null : metric === 'tokensPerSecond' ? value : value / 1000,
              format,
              2,
            ),
            unit:
              metric === 'tokensPerSecond'
                ? t('aiUsage.tokensPerSecondUnit')
                : t('aiUsage.secondsUnit'),
            caption: t('aiUsage.samples', { value: formatUsageNumber(item.sampleCount, format) }),
          };
        })}
      />
      <Analytics.Group>
        <Analytics.Heading
          title={t('chat.messageUsage.firstToken')}
          info={{
            accessibilityLabel: t('aiUsage.performanceInfo'),
            text: t('aiUsage.performanceInfoDescription'),
          }}
        />
        <Analytics.Samples
          emptyLabel={t('aiUsage.samples', { value: formatUsageNumber(0, format) })}
          items={models.map((model) => {
            const value = model[statistic];
            const label = model.modelId ?? t('aiUsage.unknownModel');
            return {
              id: JSON.stringify([model.providerId, model.modelId]),
              label,
              accessibilityLabel: `${label}, ${t('aiUsage.viewRecords')}`,
              onPress: () => onSelect(model),
              value: `${formatUsageNumber(value === null ? null : value / 1000, format, 2)} ${t('aiUsage.secondsUnit')}`,
              caption: model.providerName ?? model.providerId ?? t('aiUsage.unknownProvider'),
              count: t('aiUsage.samples', { value: formatUsageNumber(model.sampleCount, format) }),
              ratio: maximum > 0 && value !== null ? value / maximum : 0,
            };
          })}
        />
      </Analytics.Group>
    </ContentStack>
  );
}
