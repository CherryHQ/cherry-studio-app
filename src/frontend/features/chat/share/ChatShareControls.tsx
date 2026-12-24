import { TranscriptSelection } from '@cherrystudio/ui/components';
import { memo, type PropsWithChildren } from 'react';
import { useTranslation } from 'react-i18next';

import { useFocusedBackPress } from '@/frontend/appShell/navigation';
import type { MessageListItem } from '@/frontend/components/Message';

import { useChatMessageRow } from '../components/ChatWorkspace/context/ChatMessageRowContext';
import {
  useChatShareSelectionActions,
  useChatShareFooterHeight,
  useChatShareSelectionCount,
  useChatShareSelectionState,
  useIsChatMessageSelected,
  useIsChatShareSelecting,
} from './chatShareSelection';

export const ChatShareComposerGuard = memo(function ChatShareComposerGuard({
  children,
}: PropsWithChildren) {
  const isSelecting = useIsChatShareSelecting();
  return (
    <TranscriptSelection.ComposerGuard hidden={isSelecting}>
      {children}
    </TranscriptSelection.ComposerGuard>
  );
});

export const ChatShareSelectionControls = memo(function ChatShareSelectionControls() {
  const isSelecting = useIsChatShareSelecting();
  return isSelecting ? <ActiveChatShareSelectionControls /> : null;
});

function ActiveChatShareSelectionControls() {
  const { t } = useTranslation();
  const { isEditing, isSharing, isSelectingAll, allSelected } = useChatShareSelectionState();
  const { cancelSelection, confirmSelection, toggleAll } = useChatShareSelectionActions();
  const { onHeightChange } = useChatShareFooterHeight();
  const count = useChatShareSelectionCount();
  useFocusedBackPress(cancelSelection, isEditing);
  if (!isEditing) return null;
  return (
    <TranscriptSelection.Footer
      onHeightChange={onHeightChange}
      disabled={!count}
      applying={isSharing}
      selectingAll={isSelectingAll}
      onToggleAll={toggleAll}
      onConfirm={confirmSelection}
      toggleLabel={t(allSelected ? 'common.selection.deselectAll' : 'common.selection.selectAll')}
      confirmLabel={t('common.share')}
    />
  );
}

/** Whole-row selection preserves native body scrolling and stationary text selection. */
export function ChatShareSelectionRow({
  message,
  children,
}: PropsWithChildren<{ message: MessageListItem }>) {
  const isSelecting = useIsChatShareSelecting();
  return isSelecting ? (
    <ActiveMessageSelection message={message}>{children}</ActiveMessageSelection>
  ) : (
    children
  );
}

export function useChatMessageSelection(message: MessageListItem) {
  const { t } = useTranslation();
  const { isSharing, isSelectingAll } = useChatShareSelectionState();
  const { toggleMessage } = useChatShareSelectionActions();
  const selected = useIsChatMessageSelected(message.id);
  const row = useChatMessageRow(message.id);
  const unavailable =
    row.completeness === 'partial' ||
    row.messageState === 'pending' ||
    row.messageState === 'streaming' ||
    message.status === 'pending';
  const disabled = isSharing || isSelectingAll || (unavailable && !selected);
  const label = t('chat.share.selectMessage', {
    role: t(message.role === 'user' ? 'chat.share.user' : 'chat.share.assistant'),
  });
  return { row, selected, disabled, label, toggleMessage };
}

function ActiveMessageSelection({
  message,
  children,
}: PropsWithChildren<{ message: MessageListItem }>) {
  const { row, selected, disabled, label, toggleMessage } = useChatMessageSelection(message);
  const previousSelected = useIsChatMessageSelected(
    row.showsTimestamp ? undefined : row.previousMessageId,
  );
  const nextSelected = useIsChatMessageSelected(
    row.nextShowsTimestamp ? undefined : row.nextMessageId,
  );
  return (
    <TranscriptSelection.Row
      id={message.id}
      role={message.role}
      disabled={disabled}
      selected={selected}
      previousSelected={previousSelected}
      nextSelected={nextSelected}
      hasPrevious={Boolean(row.previousMessageId)}
      measureDirectly={row.showsTimestamp}
      label={label}
      onToggle={toggleMessage}
      testID={`chat-share-select-${message.id}`}
    >
      {children}
    </TranscriptSelection.Row>
  );
}
