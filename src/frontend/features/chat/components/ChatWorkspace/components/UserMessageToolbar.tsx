import CopyIcon from '@cherrystudio/app-icons/icons/copy';
import PencilIcon from '@cherrystudio/app-icons/icons/pencil';
import ShareIcon from '@cherrystudio/app-icons/icons/share';
import { Glyph, MessageMenu, type MessageMenuItem } from '@cherrystudio/ui/components';
import { useTranslation } from 'react-i18next';

import type { MessageListItem } from '@/frontend/components/Message';

import {
  useAssistantMessageActions,
  useAssistantMessageActionsState,
  useMessageActionsBusy,
} from '../context/AssistantMessageActionsProvider';
import { useChatMessageRow } from '../context/ChatMessageRowContext';
import { copyAssistantMessageText } from '../utils/copyAssistantMessageText';

/** A file-only question still supports sharing, but has no text to edit or select. */
export function UserMessageToolbar({
  message,
  timestamp,
}: {
  message: MessageListItem;
  timestamp?: string;
}) {
  const { t } = useTranslation();
  const { isAssistantToolbarEnabled } = useAssistantMessageActionsState();
  const { canEditQuestion, isEditQuestionUnavailable } = useChatMessageRow(message.id);
  const { copyAssistantMessage, editQuestion, shareAssistantMessage } =
    useAssistantMessageActions();
  const busy = useMessageActionsBusy();
  if (!isAssistantToolbarEnabled || message.status === 'pending') return null;

  const parts = message.data.parts ?? [];
  const text = copyAssistantMessageText(parts, message.data.citationSources);
  if (!text && !parts.some((part) => part.type === 'file')) return null;
  const items: MessageMenuItem[] = [];
  if (text) {
    items.push({
      id: 'copy',
      label: t('common.copy'),
      icon: <Glyph icon={CopyIcon} size="control" />,
      onPress: () =>
        void copyAssistantMessage({ messageId: message.id, text, notifySuccess: true }),
      testID: 'user-message-copy',
    });
    if (editQuestion && canEditQuestion) {
      items.push({
        id: 'edit',
        label: t('chat.messageActions.editQuestionAction'),
        icon: <Glyph icon={PencilIcon} size="control" />,
        disabled: busy || isEditQuestionUnavailable,
        onPress: () => editQuestion({ messageId: message.id }),
        testID: 'user-message-edit',
      });
    }
  }
  items.push({
    id: 'share',
    label: t('chat.messageActions.share'),
    icon: <Glyph icon={ShareIcon} size="control" />,
    onPress: () => shareAssistantMessage({ messageId: message.id }),
    testID: 'user-message-share',
  });

  return (
    <MessageMenu.Panel
      items={items}
      selectTextLabel={
        text && parts.some((part) => part.type === 'text')
          ? t('chat.messageActions.selectText')
          : undefined
      }
      timestamp={timestamp}
      testID="user-message-menu"
    />
  );
}
