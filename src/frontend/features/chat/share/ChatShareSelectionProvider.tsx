import { useToast } from '@cherrystudio/ui/components';
import { useFocusEffect } from 'expo-router';
import {
  type PropsWithChildren,
  use,
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { useTranslation } from 'react-i18next';
import { Keyboard } from 'react-native';

import type { ConversationMessage } from '@/frontend/appShell/conversation';
import { useShareSelectionTasks } from '@/frontend/appShell/sharing';
import { areAllSelected } from '@/frontend/components/Selection';
import { DOCUMENT_EXPORT_MAX_SECTIONS } from '@/shared/contracts/documentExport';

import {
  ChatShareSelectionActionsContext,
  ChatShareSelectionStateContext,
  ChatShareSelectionStoreContext,
  createChatShareSelectionStore,
} from './chatShareSelection';
import type { ChatShareTarget, ChatShareTranslations } from './chatShareTarget';
import { useShareChat } from './useShareChat';

const EMPTY_MESSAGES: readonly ConversationMessage[] = [];

export function ChatShareSelectionProvider({
  children,
  target,
  messages = EMPTY_MESSAGES,
  initialMessageId,
}: PropsWithChildren<{
  target?: ChatShareTarget;
  messages?: readonly ConversationMessage[];
  initialMessageId?: string;
}>) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const scope = use(ChatShareSelectionStoreContext);
  const [store] = useState(() => scope ?? createChatShareSelectionStore(initialMessageId));
  const isActive = useSyncExternalStore(store.subscribe, store.getIsEditing, store.getIsEditing);
  const selectedIds = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  const [selection, setSelection] = useState<{
    target?: ChatShareTarget;
    translations?: ChatShareTranslations;
  }>(() => ({ target }));
  const selectedTarget = useMemo(
    () =>
      selection.target
        ? {
            ...selection.target,
            translations: selection.translations ?? selection.target.translations,
          }
        : undefined,
    [selection.target, selection.translations],
  );
  const { shareChat, isSharing, cancelShare } = useShareChat(selectedTarget);
  const isEditing = selection.target === target && isActive;
  const [allSelection, setAllSelection] = useState<{
    target: ChatShareTarget;
    ids: readonly string[];
  }>();
  const {
    abortSelectAll,
    cancel: resetSelectAll,
    getState: getSelectAllState,
    isRunning: isSelectingAll,
    run: selectAll,
  } = useShareSelectionTasks(target, store, cancelShare);
  const messagesRef = useRef(messages);
  useLayoutEffect(() => {
    messagesRef.current = messages;
  }, [messages]);
  const showLimit = useCallback(
    () =>
      toast.show({
        label: t('chat.share.selectionLimit', { count: DOCUMENT_EXPORT_MAX_SECTIONS }),
        variant: 'danger',
      }),
    [t, toast],
  );
  const changeSelection = useCallback(
    (ids: readonly string[], selected: boolean) => {
      if (isSharing || getSelectAllState().status === 'running') return;
      const current = store.getSnapshot();
      const next = new Set(current);
      for (const id of ids) {
        if (selected) {
          next.add(id);
          const messages = messagesRef.current;
          const position = messages.findIndex(
            (message) => message.key === id && message.display.role === 'user',
          );
          if (position >= 0) {
            const answer = messages[position + 1];
            if (
              answer?.display.role === 'assistant' &&
              answer.completeness === 'complete' &&
              !['pending', 'streaming'].includes(answer.state)
            )
              next.add(answer.key);
          }
        } else next.delete(id);
      }
      if (next.size > DOCUMENT_EXPORT_MAX_SECTIONS) {
        showLimit();
        return;
      }
      if (next.size === current.size && [...next].every((id) => current.has(id))) return;
      store.setSelectedIds(next);
    },
    [getSelectAllState, isSharing, showLimit, store],
  );
  const beginSelection = useCallback(
    (messageId: string, translations?: ChatShareTranslations) => {
      if (!target || isSharing) return;
      Keyboard.dismiss();
      resetSelectAll();
      store.setSelectedIds(new Set());
      changeSelection([messageId], true);
      setSelection({ target, translations });
      setAllSelection(undefined);
      store.beginSelection();
    },
    [changeSelection, isSharing, resetSelectAll, store, target],
  );
  const cancelSelection = store.cancelSelection;
  const toggleMessage = useCallback(
    (messageId: string) => changeSelection([messageId], !store.getSnapshot().has(messageId)),
    [changeSelection, store],
  );
  const allSelected = Boolean(
    allSelection && allSelection.target === target && areAllSelected(selectedIds, allSelection.ids),
  );
  const toggleAll = useCallback(() => {
    if (!target || isSharing || getSelectAllState().status === 'running') return;
    if (allSelection?.target === target && areAllSelected(store.getSnapshot(), allSelection.ids)) {
      store.setSelectedIds(new Set());
      return;
    }
    void selectAll(async ({ signal, isCurrent }) => {
      try {
        const ids = await target.readSelectableIds(signal);
        if (!isCurrent() || !store.getIsEditing()) return;
        if (ids.length > DOCUMENT_EXPORT_MAX_SECTIONS) {
          showLimit();
          return;
        }
        setAllSelection({ target, ids });
        store.setSelectedIds(new Set(ids));
      } catch {
        if (isCurrent()) toast.show({ label: t('chat.share.loadFailed'), variant: 'danger' });
      }
    });
  }, [allSelection, getSelectAllState, isSharing, selectAll, showLimit, store, t, target, toast]);
  const confirmSelection = useCallback(() => {
    const ids = store.getSnapshot();
    if (
      ids.size &&
      store.getIsEditing() &&
      !isSharing &&
      getSelectAllState().status !== 'running' &&
      selection.target === target
    ) {
      shareChat([...ids]);
      cancelSelection();
    }
  }, [cancelSelection, getSelectAllState, isSharing, selection.target, shareChat, store, target]);
  useFocusEffect(
    useCallback(
      () => () => {
        cancelShare();
        abortSelectAll();
      },
      [abortSelectAll, cancelShare],
    ),
  );
  const state = useMemo(
    () => ({ isSharing, isEditing, isSelectingAll, allSelected }),
    [isSharing, isEditing, isSelectingAll, allSelected],
  );
  const actions = useMemo(
    () => ({
      toggleMessage,
      selectMessages: changeSelection,
      toggleAll,
      confirmSelection,
      beginSelection,
      cancelSelection,
    }),
    [beginSelection, cancelSelection, changeSelection, confirmSelection, toggleAll, toggleMessage],
  );
  return (
    <ChatShareSelectionStoreContext value={store}>
      <ChatShareSelectionStateContext value={state}>
        <ChatShareSelectionActionsContext value={actions}>
          {children}
        </ChatShareSelectionActionsContext>
      </ChatShareSelectionStateContext>
    </ChatShareSelectionStoreContext>
  );
}
