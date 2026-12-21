import CheckIcon from '@cherrystudio/app-icons/icons/check';
import CopyIcon from '@cherrystudio/app-icons/icons/copy';
import PencilIcon from '@cherrystudio/app-icons/icons/pencil';
import ShareIcon from '@cherrystudio/app-icons/icons/share';
import { Button, Glyph, MessageActions } from '@cherrystudio/ui/components';
import { MorphSlot } from '@cherrystudio/ui/motion';
import { memo, useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import type { MessageListItem } from '@/frontend/components/Message';

import {
  useAssistantMessageActions,
  useAssistantMessageActionsState,
  useIsMessageCopied,
  useMessageActionsBusy,
} from '../context/AssistantMessageActionsProvider';
import { useChatMessageRow } from '../context/ChatMessageRowContext';
import { copyAssistantMessageText } from '../utils/copyAssistantMessageText';

type UserMessageToolbarProps = {
  message: MessageListItem;
};

/**
 * Exposes copy, edit, and share directly beneath settled user messages so
 * message text keeps native selection without a competing long-press menu.
 */
export const UserMessageToolbar = memo(function UserMessageToolbar({
  message,
}: UserMessageToolbarProps) {
  const { t } = useTranslation();
  const { isAssistantToolbarEnabled } = useAssistantMessageActionsState();
  const { canEditQuestion, isEditQuestionUnavailable } = useChatMessageRow(message.id);
  const { copyAssistantMessage, editQuestion, shareAssistantMessage } =
    useAssistantMessageActions();
  const isCopied = useIsMessageCopied(message.id);
  const isSettled = isAssistantToolbarEnabled && message.status !== 'pending';
  const copyText = useMemo(
    () =>
      isSettled
        ? copyAssistantMessageText(message.data.parts ?? [], message.data.citationSources)
        : '',
    [isSettled, message],
  );
  const hasShareableAttachment =
    isSettled && (message.data.parts?.some((part) => part.type === 'file') ?? false);
  if (!isSettled || (!copyText && !hasShareableAttachment)) {
    return null;
  }

  const onEditQuestion =
    copyText && editQuestion && canEditQuestion
      ? () => editQuestion({ messageId: message.id })
      : undefined;

  return (
    <MessageActions testID="user-message-toolbar">
      {copyText ? (
        <Button
          accessibilityLabel={t(isCopied ? 'chat.messageActions.copied' : 'common.copy')}
          icon={
            <MorphSlot centered slotKey={isCopied ? 'copied' : 'copy'} key={message.id}>
              {isCopied ? (
                <Glyph icon={CheckIcon} size="message" tone="success" />
              ) : (
                <Glyph icon={CopyIcon} size="message" tone="muted" />
              )}
            </MorphSlot>
          }
          onPress={() => void copyAssistantMessage({ messageId: message.id, text: copyText })}
          size="xs"
          testID="user-message-copy"
          variant="ghost"
        />
      ) : null}
      {onEditQuestion ? (
        <EditQuestionButton
          isUnavailable={isEditQuestionUnavailable}
          label={t('chat.messageActions.editQuestionAction')}
          onPress={onEditQuestion}
        />
      ) : null}
      <Button
        accessibilityLabel={t('chat.messageActions.share')}
        icon={<Glyph icon={ShareIcon} size="message" tone="muted" />}
        onPress={() => shareAssistantMessage({ messageId: message.id })}
        size="xs"
        testID="user-message-share"
        variant="ghost"
      />
    </MessageActions>
  );
});

function EditQuestionButton({
  isUnavailable,
  label,
  onPress,
}: {
  isUnavailable?: boolean;
  label: string;
  onPress: () => void;
}) {
  const isBusy = useMessageActionsBusy();
  return (
    <Button
      accessibilityLabel={label}
      disabled={isBusy || isUnavailable}
      icon={<Glyph icon={PencilIcon} size="message" tone="muted" />}
      onPress={onPress}
      size="xs"
      testID="user-message-edit"
      variant="ghost"
    />
  );
}
