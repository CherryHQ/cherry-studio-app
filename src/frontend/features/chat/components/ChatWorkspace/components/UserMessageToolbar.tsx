import { MessageActions } from '@cherrystudio/ui/components';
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
import { MessageToolbarButton, type MessageToolbarAction } from './MessageToolbarButton';

type UserMessageToolbarProps = {
  message: MessageListItem;
};

export function useUserToolbar(message: MessageListItem): MessageToolbarAction[] {
  const busy = useMessageActionsBusy();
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
    return [];
  }

  const onEditQuestion =
    copyText && editQuestion && canEditQuestion
      ? () => editQuestion({ messageId: message.id })
      : undefined;

  const actions: MessageToolbarAction[] = [];
  if (copyText)
    actions.push({
      id: 'copy',
      icon: isCopied ? 'check' : 'copy',
      tone: isCopied ? 'success' : 'muted',
      transition: isCopied ? 'copied' : 'copy',
      label: t(isCopied ? 'chat.messageActions.copied' : 'common.copy'),
      onPress: () => void copyAssistantMessage({ messageId: message.id, text: copyText }),
      testID: 'user-message-copy',
    });
  if (onEditQuestion)
    actions.push({
      id: 'edit',
      icon: 'edit',
      disabled: busy || isEditQuestionUnavailable,
      label: t('chat.messageActions.editQuestionAction'),
      onPress: onEditQuestion,
      testID: 'user-message-edit',
    });
  actions.push({
    id: 'share',
    icon: 'share',
    label: t('chat.messageActions.share'),
    onPress: () => shareAssistantMessage({ messageId: message.id }),
    testID: 'user-message-share',
  });
  return actions;
}

export const UserMessageToolbar = memo(function UserMessageToolbar({
  message,
}: UserMessageToolbarProps) {
  const actions = useUserToolbar(message);
  if (!actions.length) return null;
  return (
    <MessageActions testID="user-message-toolbar">
      {actions.map((action) => (
        <MessageToolbarButton key={action.id} action={action} messageId={message.id} />
      ))}
    </MessageActions>
  );
});
