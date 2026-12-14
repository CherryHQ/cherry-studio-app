import TriangleAlertIcon from '@cherrystudio/app-icons/icons/triangle-alert';
import { Typography } from '@cherrystudio/ui/components';
import { Inline, ContentStack } from '@cherrystudio/ui/layout';
import { memo, type ReactNode, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';

import { FilePart } from '../parts/FilePart';
import { MessageParts } from '../parts/MessageParts';
import type { MessageListItem } from '../types';
import { attachmentNotices } from './attachmentNotices';
import { partitionUserMessageParts } from './partitionUserMessageParts';
import { UserMessageAttachments } from './UserMessageAttachments';
import {
  USER_MESSAGE_BUBBLE_HORIZONTAL_PADDING,
  USER_MESSAGE_BUBBLE_VERTICAL_PADDING,
} from './userMessageLayout';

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
    <ContentStack align="end" size="fullWidth">
      <View
        className={variant === 'selection' ? 'w-[86%] items-end gap-2' : 'w-[88%] items-end gap-2'}
      >
        {attachments || fileParts.length > 0 ? (
          <ContentStack align="end" gap="tight" size="fullWidth">
            <UserMessageAttachments>
              {attachments ??
                fileParts.map(({ part }) => (
                  <FilePart excludeBackgroundPress={false} key={part.url} part={part} />
                ))}
            </UserMessageAttachments>
            {notices.length > 0 ? (
              <ContentStack align="end" gap="tight" size="fullWidth">
                {notices.map((notice) =>
                  notice.tone === 'neutral' ? (
                    <Typography.Caption align="right" key={notice.key}>
                      {notice.text}
                    </Typography.Caption>
                  ) : (
                    <Inline align="start" gap="snug" key={notice.key}>
                      <TriangleAlertIcon className="mt-0.5 size-3.5 shrink-0 text-warning" />
                      <Typography.Caption fit="compress">{notice.text}</Typography.Caption>
                    </Inline>
                  ),
                )}
              </ContentStack>
            ) : null}
          </ContentStack>
        ) : null}
        {bodyMessage ? (
          <View
            className={
              editingContext === 'continuation'
                ? 'self-end rounded-3xl bg-transparent'
                : 'self-end rounded-3xl bg-chat-user'
            }
            style={styles.bubble}
          >
            {editingContext === 'question' ? (
              <View
                pointerEvents="none"
                className="absolute inset-0 rounded-3xl border-[1.5px] border-border-selected"
                testID="editing-question-outline"
              />
            ) : null}
            <MessageParts message={bodyMessage} renderMode="plainText" />
          </View>
        ) : null}
        {quote}
      </View>
    </ContentStack>
  );
});

const styles = StyleSheet.create({
  bubble: {
    paddingHorizontal: USER_MESSAGE_BUBBLE_HORIZONTAL_PADDING,
    paddingVertical: USER_MESSAGE_BUBBLE_VERTICAL_PADDING,
  },
});
