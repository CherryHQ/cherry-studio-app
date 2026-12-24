import { MessageFooter, MessageMenu } from '@cherrystudio/ui/components';
import { avatarMetrics } from '@cherrystudio/ui/layout';
import { createContext, type ReactNode, use, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { ModelAvatar } from '@/frontend/components/Avatar';
import type { MessageListItem } from '@/frontend/components/Message';

import {
  buildMessageUsageSummaryDisplay,
  getMessageDurationMs,
  getMessageTokenUsage,
} from '../utils/messageUsage';
import { LocalMessageUsageDetail, MessageUsageDetail } from './MessageUsageDetail';

export type RenderUsageDetail = (onClose: () => void) => ReactNode;
// The detail sheet must outlive the transient menu which opened it.
export const MessageUsageMenuContext = createContext<((detail: RenderUsageDetail) => void) | null>(
  null,
);

export function AssistantMessageUsage({ message }: { message: MessageListItem }) {
  if (message.status === 'pending') return null;
  const { totalTokens } = getMessageTokenUsage(message.stats);
  return (
    <MessageUsageButton
      message={message}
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
      message={message}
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
  message,
  totalTokens,
  durationMs,
  renderDetail,
}: {
  message: MessageListItem;
  totalTokens?: number;
  durationMs?: number;
  renderDetail: RenderUsageDetail;
}) {
  const messageId = message.id;
  const showDetail = use(MessageUsageMenuContext);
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
    secondsOnly: !!showDetail,
  });

  if (showDetail) {
    return (
      <MessageMenu.Info
        accessibilityHint={t('chat.messageUsage.openHint')}
        accessibilityLabel={[message.model?.name, accessibilityLabel].filter(Boolean).join(', ')}
        icon={
          message.model ? (
            <ModelAvatar model={message.model} size={avatarMetrics.author} />
          ) : undefined
        }
        label={accessibilityLabel}
        onPress={() => showDetail(renderDetail)}
        testID="assistant-message-usage"
      />
    );
  }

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
