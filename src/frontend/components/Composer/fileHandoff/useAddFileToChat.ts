import { createChatSelectionHandoff, type ChatTarget } from '@/frontend/appShell/navigation/chat';
import type { ResolvedFile } from '@/shared/contracts/file';

import { createReadyAttachmentDraft } from '../utils/composerAttachments';
import { useReturnToChat } from './useReturnToChat';
import { useSelectionSourceChat } from './useSelectionSourceChat';

/**
 * Adds the previewed file to the chat that opened it, without sending.
 * A chat whose Agent cannot take the file offers no action.
 */
export function useAddFileToChat(
  file: ResolvedFile | undefined,
  sourceChat: ChatTarget | undefined,
) {
  const { isResolving, returnsToSourceChat } = useSelectionSourceChat(
    file ? sourceChat : undefined,
  );
  const returnToChat = useReturnToChat();

  return {
    isResolving,
    returnsToSourceChat,
    add: () => {
      if (!file || !sourceChat || isResolving || !returnsToSourceChat) return;
      const attachment = createReadyAttachmentDraft(file, `file-entry:${file.entry.id}`);
      returnToChat({ ...sourceChat, selectionHandoff: createChatSelectionHandoff({ attachment }) });
    },
  };
}
