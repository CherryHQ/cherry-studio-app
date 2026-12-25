import { TranscriptSelection } from '@cherrystudio/ui/components';
import { type PropsWithChildren, type RefObject, use } from 'react';

import type { MessageListHandle } from '@/frontend/components/Message';

import {
  ChatShareSelectionActionsContext,
  ChatShareSelectionStateContext,
  ChatShareSelectionStoreContext,
  useIsChatShareSelecting,
} from '../chatShareSelection';

/** Keep the same list mounted, even outside a share-enabled conversation. */
export function ChatShareDragSelection(
  props: PropsWithChildren<{
    listRef: RefObject<MessageListHandle | null>;
    topInset: number;
    bottomInset: number;
  }>,
) {
  const selecting = useIsChatShareSelecting();
  const state = use(ChatShareSelectionStateContext);
  const store = use(ChatShareSelectionStoreContext);
  const actions = use(ChatShareSelectionActionsContext);
  const controls =
    selecting && state && store && actions
      ? {
          blocked: state.isSharing || state.isSelectingAll,
          isSelected: (id: string) => store.getSnapshot().has(id),
          toggleMessage: actions.toggleMessage,
          selectMessages: actions.selectMessages,
        }
      : undefined;
  return <TranscriptSelection {...props} controls={controls} />;
}
