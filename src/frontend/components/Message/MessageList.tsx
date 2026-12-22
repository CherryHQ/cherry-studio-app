import {
  TranscriptList,
  MarkdownStyleProvider,
  type TranscriptMemory,
} from '@cherrystudio/ui/components';
import { type PropsWithChildren, useCallback } from 'react';
import { useTranslation } from 'react-i18next';

import { MarkdownTextConfigProvider } from '@/frontend/components/MarkdownText';
import { cacheService } from '@/frontend/data/CacheService';
import { loggerService } from '@/shared/core/logger/LoggerService';
import { deepEqual } from '@/shared/utils/deepEqual';

import {
  getMessageRowType,
  messageKeyExtractor,
  shouldRestoreMessagePosition,
} from './list/messageListLayout';
import { MessageListRow } from './list/MessageListRow';
import type { MessageListItem, MessageListProps } from './types';

const scrollLog = loggerService.withContext('ChatScroll');
function cacheKeyFor(dataKey: string): `chat.scroll_anchor.${string}` {
  return `chat.scroll_anchor.${dataKey}`;
}

export const messageListMemory: TranscriptMemory = {
  read: (key) => cacheService.get(cacheKeyFor(key)),
  write: (key, anchor) => cacheService.set(cacheKeyFor(key), anchor),
  onScrollError: (error, reason) =>
    scrollLog.warn('[SCROLL] liveEdgeScroll failed', error as Error, { reason }),
};

function areMessageListItemsEqual(previous: MessageListItem, next: MessageListItem) {
  return (
    previous.id === next.id &&
    previous.revision === next.revision &&
    previous.status === next.status &&
    previous.branch?.key === next.branch?.key &&
    deepEqual(previous, next)
  );
}

export function MessageContent({ children }: PropsWithChildren) {
  return (
    <MarkdownStyleProvider>
      <MarkdownTextConfigProvider>{children}</MarkdownTextConfigProvider>
    </MarkdownStyleProvider>
  );
}

/** The transcript owns its viewport. The feature decides which rows and saved positions are valid. */
export function MessageList({ renderMessage, ...props }: MessageListProps) {
  const { t } = useTranslation();
  const renderRow = useCallback(
    (message: MessageListItem, extraData: unknown) => (
      <MessageListRow message={message} renderMessage={renderMessage} extraData={extraData} />
    ),
    [renderMessage],
  );
  return (
    <TranscriptList
      {...props}
      contentProvider={MessageContent}
      getItemType={getMessageRowType}
      itemsAreEqual={areMessageListItemsEqual}
      keyExtractor={messageKeyExtractor}
      memory={messageListMemory}
      renderRow={renderRow}
      scrollToBottomLabel={t('chat.message.scrollToBottom')}
      shouldRestorePosition={shouldRestoreMessagePosition}
      testID="chat-message-list"
    />
  );
}
