import { Button, ContentState, Spinner, Typography } from '@cherrystudio/ui/components';
import { Inline } from '@cherrystudio/ui/layout';
import type { ReactNode } from 'react';

import { AiUsageDetail } from '@/frontend/components/AiUsageDetail';
import type { MessageListItem } from '@/frontend/components/Message';
import { useI18n } from '@/frontend/i18n';
import type { MessageUsageSummary } from '@/shared/contracts/messageUsage';

import { useMessageUsageRecords } from '../../hooks/useMessageUsageRecords';
import { getMessageUsageDetails } from '../../utils/messageUsage';

export function MessageUsageDetail({
  message,
  onClose,
  detail,
  providerName,
  children,
}: {
  message: MessageListItem;
  onClose: () => void;
  detail: MessageUsageSummary;
  providerName?: string;
  children?: ReactNode;
}) {
  const { t } = useI18n();
  return (
    <AiUsageDetail
      model={message.model}
      createdAt={message.createdAt}
      detail={detail}
      providerName={providerName}
      onClose={onClose}
      testID="message-usage-detail"
      title={t('chat.messageUsage.title')}
    >
      {children}
    </AiUsageDetail>
  );
}

/** Only the local owner reads the local accounting ledger. */
export function LocalMessageUsageDetail({
  message,
  onClose,
}: {
  message: MessageListItem;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const { error, isLoading, records, refresh } = useMessageUsageRecords(message.id);
  const detail = getMessageUsageDetails(message.stats, records, message.model);
  const providerName = message.model
    ? (records.find((record) => record.providerId === message.model?.providerId)?.providerName ??
      message.model.providerId)
    : undefined;
  return (
    <MessageUsageDetail
      message={message}
      detail={detail}
      providerName={providerName}
      onClose={onClose}
    >
      {error ? (
        <ContentState.Error
          primaryAction={{ children: t('common.retry'), onPress: () => void refresh() }}
          title={t('chat.messageUsage.loadError')}
        />
      ) : isLoading ? (
        <Inline gap="compact">
          <Spinner accessibilityLabel={t('chat.messageUsage.loading')} size="sm" />
          <Typography.Caption>{t('chat.messageUsage.loading')}</Typography.Caption>
        </Inline>
      ) : records.length === 0 ? (
        <Inline wrap justify="between" gap="wrapped">
          <Typography.Caption fit="compress">{t('chat.messageUsage.noRecords')}</Typography.Caption>
          <Button onPress={() => void refresh()} size="inline" variant="ghost">
            <Typography.Caption emphasis="medium" tone="default">
              {t('common.retry')}
            </Typography.Caption>
          </Button>
        </Inline>
      ) : null}
    </MessageUsageDetail>
  );
}
