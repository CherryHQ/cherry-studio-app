import { MessageBubble } from '@cherrystudio/ui/components';
import { memo, type ReactNode, useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import { FilePart } from '../parts/FilePart';
import { MessageParts } from '../parts/MessageParts';
import type { MessageListItem } from '../types';
import { attachmentNotices } from './attachmentNotices';
import { partitionUserMessageParts } from './partitionUserMessageParts';
type UserMessageProps = {
  attachments?: ReactNode;
  message: MessageListItem;
  /** The message this one replies to, under the bubble. */
  quote?: ReactNode;
  variant?: 'default' | 'selection';
  editingContext?: 'question' | 'continuation';
};

export const UserMessage = memo(function UserMessage({
  attachments,
  message,
  quote,
  variant = 'default',
  editingContext,
}: UserMessageProps) {
  const { t } = useTranslation();
  const { attachments: fileParts, bodyMessage } = useMemo(
    () => partitionUserMessageParts(message),
    [message],
  );
  // Source-owned attachment cards report their own delivery.
  const notices = attachments ? [] : attachmentNotices(fileParts, t);

  return (
    <MessageBubble
      attachments={
        attachments ??
        (fileParts.length
          ? fileParts.map(({ part }) => (
              <FilePart excludeBackgroundPress={false} key={part.url} part={part} />
            ))
          : null)
      }
      notices={notices}
      editingContext={editingContext}
      variant={variant}
      quote={quote}
      outlineTestID="editing-question-outline"
    >
      {bodyMessage ? <MessageParts message={bodyMessage} renderMode="plainText" /> : null}
    </MessageBubble>
  );
});
