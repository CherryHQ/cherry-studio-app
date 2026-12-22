import { MessageFooter } from '@cherrystudio/ui/components';
import { type ReactNode, useState } from 'react';
import { useTranslation } from 'react-i18next';

import type { MessageListItem } from '@/frontend/components/Message';

import {
  buildMessageUsageSummaryDisplay,
  getMessageDurationMs,
  getMessageTokenUsage,
} from '../utils/messageUsage';
import { LocalMessageUsageDetail, MessageUsageDetail } from './MessageUsageDetail';

export function AssistantMessageUsage({ message }: { message: MessageListItem }) {
  if (message.status === 'pending') return null;
  const { totalTokens } = getMessageTokenUsage(message.stats);
  return (
    <MessageUsageButton
      messageId={message.id}
      totalTokens={totalTokens}
      durationMs={getMessageDurationMs(message.stats)}
      renderDetail={(onClose) => <LocalMessageUsageDetail message={message} onClose={onClose} />}
    />
  );
}

export function RemoteAssistantMessageUsage({ message }: { message: MessageListItem }) {
  if (message.status === 'pending') return null;
  const usage = message.usage ?? {};
  const detail = {
    ...usage,
    endToEndTokensPerSecond:
      usage.outputTokens !== undefined && usage.durationMs !== undefined && usage.durationMs > 0
        ? usage.outputTokens / (usage.durationMs / 1000)
        : undefined,
  };
  return (
    <MessageUsageButton
      messageId={message.id}
      totalTokens={usage.totalTokens}
      durationMs={usage.durationMs}
      renderDetail={(onClose) => (
        <MessageUsageDetail
          message={message}
          detail={detail}
          providerName={message.model?.providerId}
          onClose={onClose}
        />
      )}
    />
  );
}

function MessageUsageButton({
  messageId,
  totalTokens,
  durationMs,
  renderDetail,
}: {
  messageId: string;
  totalTokens?: number;
  durationMs?: number;
  renderDetail: (onClose: () => void) => ReactNode;
}) {
  const { t, i18n } = useTranslation();
  const [openMessageId, setOpenMessageId] = useState<string | null>(null);
  if (openMessageId && openMessageId !== messageId) setOpenMessageId(null);
  const isOpen = openMessageId === messageId;
  const locale = i18n.resolvedLanguage ?? i18n.language;
  const { accessibilityLabel, candidates } = buildMessageUsageSummaryDisplay({
    totalTokens,
    durationMs,
    locale,
    t,
  });

  return (
    <>
      <MessageFooter.Usage
        accessibilityHint={t('chat.messageUsage.openHint')}
        accessibilityLabel={accessibilityLabel}
        candidates={candidates}
        onPress={() => setOpenMessageId(messageId)}
        testID="assistant-message-usage"
      />
      {isOpen ? renderDetail(() => setOpenMessageId(null)) : null}
    </>
  );
}
