import { MessagePart, Typography } from '@cherrystudio/ui/components';
import { ContentStack, Inline } from '@cherrystudio/ui/layout';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Text, View } from 'react-native';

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
  const tokenSum =
    detail.inputTokens !== undefined && detail.outputTokens !== undefined
      ? detail.inputTokens + detail.outputTokens
      : 0;
  const hasTokenDistribution = Number.isFinite(tokenSum) && tokenSum > 0;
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
  const visiblePerformance = performance.filter(([, value]) => value !== undefined);

  return (
    <MessagePart.Detail onClose={onClose} sizes={DETAIL_SIZES} testID={testID} title={title}>
      <ContentStack gap="page">
        <ContentStack gap="section">
          {model ? (
            <Inline gap="control">
              <ModelAvatar model={model} size={28} />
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
            <Text
              adjustsFontSizeToFit
              className="font-semibold text-4xl text-foreground tabular-nums"
              minimumFontScale={0.6}
              numberOfLines={1}
              selectable
            >
              {detail.totalTokens === undefined ? '—' : numbers.format(detail.totalTokens)}
            </Text>
            {detail.totalTokens === undefined ? (
              <Typography.Caption>{unavailable}</Typography.Caption>
            ) : null}
          </ContentStack>
          <AiUsageDetailRow
            label={t('chat.messageUsage.requests')}
            value={
              detail.requestCount === undefined ? unavailable : numbers.format(detail.requestCount)
            }
          />
          {detail.imageCount !== undefined ? (
            <AiUsageDetailRow
              label={t('aiUsage.images')}
              value={numbers.format(detail.imageCount)}
            />
          ) : null}
          <ContentStack gap="group">
            {hasTokenDistribution ? (
              <View
                accessibilityElementsHidden
                className="h-1.5 flex-row gap-1 overflow-hidden rounded-full"
                importantForAccessibility="no-hide-descendants"
              >
                {detail.inputTokens ? (
                  <View
                    className="rounded-full bg-foreground"
                    style={{ flex: detail.inputTokens / tokenSum }}
                  />
                ) : null}
                {detail.outputTokens ? (
                  <View
                    className="rounded-full bg-muted-foreground"
                    style={{ flex: detail.outputTokens / tokenSum }}
                  />
                ) : null}
              </View>
            ) : null}
            <View className="flex-row flex-wrap gap-x-6 gap-y-5">
              <View className="min-w-32 flex-1 gap-3">
                <ContentStack gap="tight">
                  <Inline gap="snug">
                    <View className="size-1.5 rounded-full bg-foreground" />
                    <Typography.Description>{t('chat.messageUsage.input')}</Typography.Description>
                  </Inline>
                  <Text className="font-medium text-foreground text-xl tabular-nums" selectable>
                    {formatTokens(detail.inputTokens)}
                  </Text>
                </ContentStack>
                <ContentStack gap="compact">
                  {inputDetails.map(([key, value]) =>
                    value === undefined ? null : (
                      <AiUsageDetailRow key={key} label={t(key)} value={numbers.format(value)} />
                    ),
                  )}
                </ContentStack>
              </View>
              <View className="min-w-32 flex-1 gap-3">
                <ContentStack gap="tight">
                  <Inline gap="snug">
                    <View className="size-1.5 rounded-full bg-muted-foreground" />
                    <Typography.Description>{t('chat.messageUsage.output')}</Typography.Description>
                  </Inline>
                  <Text className="font-medium text-foreground text-xl tabular-nums" selectable>
                    {formatTokens(detail.outputTokens)}
                  </Text>
                </ContentStack>
                {detail.reasoningTokens !== undefined ? (
                  <AiUsageDetailRow
                    label={t('chat.messageUsage.reasoning')}
                    value={numbers.format(detail.reasoningTokens)}
                  />
                ) : null}
              </View>
            </View>
          </ContentStack>
        </ContentStack>

        {visiblePerformance.length > 0 ? (
          <ContentStack gap="group">
            <MessagePart.SectionTitle title={t('chat.messageUsage.performance')} />
            <View className="flex-row flex-wrap gap-x-6 gap-y-5">
              {visiblePerformance.map(([key, value]) => (
                <View className="min-w-32 flex-1 gap-1" key={key}>
                  <Typography.Caption>{t(key)}</Typography.Caption>
                  <Text className="font-medium text-foreground text-lg tabular-nums" selectable>
                    {value}
                  </Text>
                </View>
              ))}
            </View>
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
              <View
                className="flex-row flex-wrap items-baseline justify-between gap-x-4 gap-y-1"
                key={cost.currency}
              >
                <View className="min-w-0 shrink flex-row flex-wrap items-baseline gap-2">
                  <Typography.Compact emphasis="medium">{cost.currency}</Typography.Compact>
                  <Typography.Caption>{t(sourceKey)}</Typography.Caption>
                </View>
                <Text className="font-medium text-foreground text-xl tabular-nums" selectable>
                  {formatAiUsageCost(cost.amount, cost.currency, locale)}
                </Text>
              </View>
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

export function AiUsageDetailRow({ label, value }: { label: string; value: string }) {
  return (
    <View className="flex-row flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
      <Typography.Caption>{label}</Typography.Caption>
      <Text className="min-w-0 shrink text-foreground text-xs tabular-nums" selectable>
        {value}
      </Text>
    </View>
  );
}
