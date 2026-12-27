import { MessageFooter } from '@cherrystudio/ui/components';
import { type ReactNode, useState } from 'react';

import type { MessageListItem } from '@/frontend/components/Message';
import { useI18n } from '@/frontend/i18n';

import {
  buildMessageUsageSummaryDisplay,
  getMessageDurationMs,
  getMessageTokenUsage,
} from '../../utils/messageUsage';
import { LocalMessageUsageDetail, MessageUsageDetail } from '../MessageUsageDetail';

type UsageProps = {
  message: MessageListItem;
  renderTrigger?: (props: {
    accessibilityLabel: string;
    candidates: readonly string[];
    onPress: () => void;
  }) => ReactNode;
};

export type MessageUsageRenderer = (
  message: MessageListItem,
  renderTrigger?: UsageProps['renderTrigger'],
) => ReactNode;

export function AssistantMessageUsage({ message, renderTrigger }: UsageProps) {
  if (message.status === 'pending') return null;
  const { totalTokens } = getMessageTokenUsage(message.stats);
  return (
    <MessageUsageButton
      renderTrigger={renderTrigger}
      messageId={message.id}
      totalTokens={totalTokens}
      durationMs={getMessageDurationMs(message.stats)}
      renderDetail={(onClose) => <LocalMessageUsageDetail message={message} onClose={onClose} />}
    />
  );
}

export function RemoteAssistantMessageUsage({ message, renderTrigger }: UsageProps) {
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
      renderTrigger={renderTrigger}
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
  renderTrigger,
  messageId,
  totalTokens,
  durationMs,
  renderDetail,
}: {
  renderTrigger?: UsageProps['renderTrigger'];
  messageId: string;
  totalTokens?: number;
  durationMs?: number;
  renderDetail: (onClose: () => void) => ReactNode;
}) {
  const { t, format } = useI18n();
  const [openMessageId, setOpenMessageId] = useState<string | null>(null);
  if (openMessageId && openMessageId !== messageId) setOpenMessageId(null);
  const isOpen = openMessageId === messageId;
  const { accessibilityLabel, candidates } = buildMessageUsageSummaryDisplay({
    totalTokens,
    durationMs,
    format,
    t,
  });

  const onPress = () => setOpenMessageId(messageId);
  return (
    <>
      {renderTrigger ? (
        renderTrigger({ accessibilityLabel, candidates, onPress })
      ) : (
        <MessageFooter.Usage
          accessibilityHint={t('chat.messageUsage.openHint')}
          accessibilityLabel={accessibilityLabel}
          candidates={candidates}
          onPress={onPress}
          testID="assistant-message-usage"
        />
      )}
      {isOpen ? renderDetail(() => setOpenMessageId(null)) : null}
    </>
  );
}
