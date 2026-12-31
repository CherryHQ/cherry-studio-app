import CheckIcon from '@cherrystudio/app-icons/icons/check';
import CopyIcon from '@cherrystudio/app-icons/icons/copy';
import PencilIcon from '@cherrystudio/app-icons/icons/pencil';
import ShareIcon from '@cherrystudio/app-icons/icons/share';
import {
  Button,
  Glyph,
  MessageActions,
  MessageMenu,
  type MessageMenuItem,
} from '@cherrystudio/ui/components';
import { MorphSlot } from '@cherrystudio/ui/motion';
import { memo, useMemo } from 'react';

import type { MessageListItem } from '@/frontend/components/Message';
import { useI18n } from '@/frontend/i18n';

import {
  useAssistantMessageActions,
  useAssistantMessageActionsState,
  useIsMessageCopied,
  useMessageActionsBusy,
} from '../../context/AssistantMessageActionsProvider';
import { useChatMessageRow } from '../../context/ChatMessageRowContext';
import { copyAssistantMessageText } from '../../utils/copyAssistantMessageText';

type UserMessageToolbarProps = {
  message: MessageListItem;
  variant?: 'toolbar' | 'menu';
  timestamp?: string;
};

export const UserMessageToolbar = memo(function UserMessageToolbar({
  message,
  variant = 'toolbar',
  timestamp,
}: UserMessageToolbarProps) {
  const { t } = useI18n();
  const { isAssistantToolbarEnabled } = useAssistantMessageActionsState();
  const { canEditQuestion, isEditQuestionUnavailable } = useChatMessageRow(message.id);
  const { copyAssistantMessage, editQuestion, shareAssistantMessage } =
    useAssistantMessageActions();
  const isCopied = useIsMessageCopied(message.id);
  const busy = useMessageActionsBusy(variant === 'menu');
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

  const onCopy = () =>
    void copyAssistantMessage({
      messageId: message.id,
      text: copyText,
      notifySuccess: variant === 'menu',
    });
  const onShare = () => shareAssistantMessage({ messageId: message.id });

  if (variant === 'menu') {
    const items: MessageMenuItem[] = [];
    if (copyText) {
      items.push({
        id: 'copy',
        label: t('common.copy'),
        icon: <Glyph icon={CopyIcon} size="control" />,
        onPress: onCopy,
        testID: 'user-message-copy',
      });
    }
    if (onEditQuestion) {
      items.push({
        id: 'edit',
        label: t('chat.messageActions.editQuestionAction'),
        icon: <Glyph icon={PencilIcon} size="control" />,
        disabled: busy || isEditQuestionUnavailable,
        onPress: onEditQuestion,
        testID: 'user-message-edit',
      });
    }
    items.push({
      id: 'share',
      label: t('chat.messageActions.share'),
      icon: <Glyph icon={ShareIcon} size="control" />,
      onPress: onShare,
      testID: 'user-message-share',
    });
    return (
      <MessageMenu.Panel
        items={items}
        selectTextLabel={
          copyText && message.data.parts?.some((part) => part.type === 'text')
            ? t('chat.messageActions.selectText')
            : undefined
        }
        timestamp={timestamp}
        testID="user-message-menu"
      />
    );
  }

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
          onPress={onCopy}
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
        onPress={onShare}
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
