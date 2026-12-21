import { Analytics, MessagePart, Typography, ValueRow } from '@cherrystudio/ui/components';
import { ContentStack, Inline, avatarMetrics } from '@cherrystudio/ui/layout';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import { ModelAvatar } from '@/frontend/components/Avatar';
import { formatAiUsageCost } from '@/frontend/utils/aiUsage';
import type { MessageUsageSummary } from '@/shared/contracts/messageUsage';
import type { Model } from '@/shared/data/types/model';

const DETAIL_SIZES = ['medium', 'large', 'full'] as const;

export function AiUsageDetail({
  model,
  createdAt,
  title,
  testID,
  costDetails,
  onClose,
  detail,
  providerName,
  children,
}: {
  model?: Pick<Model, 'id' | 'modelId' | 'name' | 'providerId'>;
  createdAt?: string;
  title: string;
  testID?: string;
  costDetails?: ReactNode;
  onClose: () => void;
  detail: MessageUsageSummary & { imageCount?: number; thinkingMs?: number };
  providerName?: string;
  children?: ReactNode;
}) {
  const { t, i18n } = useTranslation();
  const locale = i18n.resolvedLanguage ?? i18n.language;
  const date = createdAt ? new Date(createdAt) : undefined;
  const formattedCreatedAt =
    date && !Number.isNaN(date.getTime())
      ? new Intl.DateTimeFormat(locale, {
          dateStyle: 'medium',
          timeStyle: 'medium',
        }).format(date)
      : undefined;
  const numbers = new Intl.NumberFormat(locale);
  const decimals = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 });
  const seconds = new Intl.NumberFormat(locale, {
    style: 'unit',
    unit: 'second',
    maximumFractionDigits: 2,
  });
  const unavailable = t('chat.messageUsage.unavailable');
  const formatTokens = (value: number | undefined) =>
    value === undefined ? unavailable : numbers.format(value);
  const formatSpeed = (value: number | undefined) =>
    value === undefined
      ? undefined
      : t('chat.messageUsage.speedValue', { value: decimals.format(value) });
  const formatDuration = (value: number | undefined) =>
    value === undefined ? undefined : seconds.format(value / 1000);
  const inputDetails = [
    ['chat.messageUsage.noCache', detail.noCacheTokens],
    ['chat.messageUsage.cacheRead', detail.cacheReadTokens],
    ['chat.messageUsage.cacheWrite', detail.cacheWriteTokens],
  ] as const;
  const performance = [
    ['chat.messageUsage.totalDuration', formatDuration(detail.durationMs)],
    ['chat.messageUsage.firstToken', formatDuration(detail.firstTokenMs)],
    ['aiUsage.thinking', formatDuration(detail.thinkingMs)],
    ['chat.messageUsage.modelSpeed', formatSpeed(detail.modelTokensPerSecond)],
    ['chat.messageUsage.totalSpeed', formatSpeed(detail.endToEndTokensPerSecond)],
    ['chat.messageUsage.toolDuration', formatDuration(detail.toolDurationMs)],
    ['chat.messageUsage.approvalDuration', formatDuration(detail.approvalDurationMs)],
  ] as const;
  const visiblePerformance = performance.flatMap(([key, value]) =>
    value === undefined ? [] : [{ key, value }],
  );

  return (
    <MessagePart.Detail onClose={onClose} sizes={DETAIL_SIZES} testID={testID} title={title}>
      <ContentStack gap="page">
        <ContentStack gap="section">
          {model ? (
            <Inline gap="control">
              <ModelAvatar model={model} size={avatarMetrics.record} />
              <ContentStack gap="detail" size="remaining">
                <Typography.Compact emphasis="medium" selectable>
                  {model.name}
                </Typography.Compact>
                <Typography.Caption selectable>{providerName}</Typography.Caption>
              </ContentStack>
            </Inline>
          ) : null}
          <ContentStack gap="tight">
            <Typography.Description>{t('chat.messageUsage.totalTokens')}</Typography.Description>

            <Analytics.Figure>
              {detail.totalTokens === undefined ? '—' : numbers.format(detail.totalTokens)}
            </Analytics.Figure>
            {detail.totalTokens === undefined ? (
              <Typography.Caption>{unavailable}</Typography.Caption>
            ) : null}
          </ContentStack>
          <ValueRow
            selectable
            variant="detail"
            label={t('chat.messageUsage.requests')}
            value={
              detail.requestCount === undefined ? unavailable : numbers.format(detail.requestCount)
            }
          />
          {detail.imageCount !== undefined ? (
            <ValueRow
              selectable
              variant="detail"
              label={t('aiUsage.images')}
              value={numbers.format(detail.imageCount)}
            />
          ) : null}
          <ContentStack gap="group">
            {detail.inputTokens !== undefined && detail.outputTokens !== undefined ? (
              <Analytics.PairTrack first={detail.inputTokens} second={detail.outputTokens} />
            ) : null}
            <Analytics.Columns>
              <Analytics.Column
                label={t('chat.messageUsage.input')}
                value={formatTokens(detail.inputTokens)}
              >
                <ContentStack gap="compact">
                  {inputDetails.map(([key, value]) =>
                    value === undefined ? null : (
                      <ValueRow
                        selectable
                        variant="detail"
                        key={key}
                        label={t(key)}
                        value={numbers.format(value)}
                      />
                    ),
                  )}
                </ContentStack>
              </Analytics.Column>
              <Analytics.Column
                label={t('chat.messageUsage.output')}
                value={formatTokens(detail.outputTokens)}
                secondary
              >
                {detail.reasoningTokens !== undefined ? (
                  <ValueRow
                    selectable
                    variant="detail"
                    label={t('chat.messageUsage.reasoning')}
                    value={numbers.format(detail.reasoningTokens)}
                  />
                ) : null}
              </Analytics.Column>
            </Analytics.Columns>
          </ContentStack>
        </ContentStack>

        {visiblePerformance.length > 0 ? (
          <ContentStack gap="group">
            <MessagePart.SectionTitle title={t('chat.messageUsage.performance')} />
            <Analytics.Columns>
              {visiblePerformance.map(({ key, value }) => (
                <Analytics.Value label={t(key)} value={value} key={key} />
              ))}
            </Analytics.Columns>
          </ContentStack>
        ) : null}

        <ContentStack gap="item">
          <MessagePart.SectionTitle title={t('chat.messageUsage.cost')} />
          {(detail.costs ?? []).map((cost) => {
            const sourceKey =
              cost.providerReportedRequestCount > 0
                ? cost.computedRequestCount > 0
                  ? 'chat.messageUsage.costMixed'
                  : 'chat.messageUsage.costBilled'
                : cost.computedRequestCount > 0
                  ? 'chat.messageUsage.costEstimated'
                  : 'chat.messageUsage.cost';
            return (
              <Analytics.Amount
                key={cost.currency}
                unit={cost.currency}
                description={t(sourceKey)}
                value={formatAiUsageCost(cost.amount, cost.currency, locale)}
              />
            );
          })}
          {(detail.costs?.length ?? 0) === 0 ? (
            <Typography.Description>{unavailable}</Typography.Description>
          ) : null}
          {costDetails}
          {detail.hasUnpricedRecords && (detail.costs?.length ?? 0) > 0 ? (
            <Typography.Caption>{t('chat.messageUsage.partialCost')}</Typography.Caption>
          ) : null}
        </ContentStack>

        {children}
        {formattedCreatedAt ? (
          <ContentStack gap="tight">
            <Typography.Caption>{t('chat.messageUsage.createdAt')}</Typography.Caption>
            <Typography.Caption format="code" tone="default" selectable>
              {formattedCreatedAt}
            </Typography.Caption>
          </ContentStack>
        ) : null}
      </ContentStack>
    </MessagePart.Detail>
  );
}
