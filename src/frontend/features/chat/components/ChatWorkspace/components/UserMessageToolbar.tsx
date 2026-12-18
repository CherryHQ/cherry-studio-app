import CheckIcon from '@cherrystudio/app-icons/icons/check';
import CopyIcon from '@cherrystudio/app-icons/icons/copy';
import EllipsisIcon from '@cherrystudio/app-icons/icons/ellipsis';
import PencilIcon from '@cherrystudio/app-icons/icons/pencil';
import ShareIcon from '@cherrystudio/app-icons/icons/share';
import { ActionMenu, Button, Glyph, MessageActions } from '@cherrystudio/ui/components';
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

export const UserMessageToolbar = memo(function UserMessageToolbar({
  message,
}: UserMessageToolbarProps) {
  const { t } = useTranslation();
  const { isAssistantToolbarEnabled } = useAssistantMessageActionsState();
  const { canEditQuestion, isEditQuestionUnavailable } = useChatMessageRow(message.id);
  const { copyAssistantMessage, editQuestion, openTextSelection, shareAssistantMessage } =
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
  if (!isSettled) {
    return null;
  }

  const onEditQuestion =
    copyText && editQuestion && canEditQuestion
      ? () => editQuestion({ messageId: message.id })
      : undefined;
  const share = () => shareAssistantMessage({ messageId: message.id });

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
      {copyText && openTextSelection ? (
        <ActionMenu
          items={[
            {
              id: 'selectText',
              label: t('chat.messageActions.selectText'),
              onPress: () => openTextSelection({ messageId: message.id, text: copyText }),
            },
            { id: 'share', label: t('chat.messageActions.share'), onPress: share },
          ]}
        >
          <Button
            accessibilityLabel={t('common.more')}
            icon={<Glyph icon={EllipsisIcon} size="message" tone="muted" />}
            size="xs"
            testID="user-message-more"
            variant="ghost"
          />
        </ActionMenu>
      ) : (
        <Button
          accessibilityLabel={t('chat.messageActions.share')}
          icon={<Glyph icon={ShareIcon} size="message" tone="muted" />}
          onPress={share}
          size="xs"
          testID="user-message-share"
          variant="ghost"
        />
      )}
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
