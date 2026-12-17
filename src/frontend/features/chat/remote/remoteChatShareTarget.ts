import type { AgentSummary, ConversationCatalog } from '@/frontend/appShell/conversation';
import type { RemoteConversationSession } from '@/frontend/appShell/conversation/remote';
import { DOCUMENT_EXPORT_MAX_SECTIONS } from '@/shared/contracts/documentExport';

import type { ChatShareTarget } from '../share/chatShareTarget';
import { prepareExportAgentAvatar } from '../share/prepareExportAgentAvatar';

export type RemoteShareAssistantInfo = Pick<AgentSummary, 'emoji' | 'name' | 'remoteAvatar'> & {
  avatarUri?: string;
};

export type RemoteShareAssistantOptions = {
  assistant?: RemoteShareAssistantInfo;
  catalog?: Pick<ConversationCatalog, 'peekAgentAvatarUri' | 'readAgentAvatar'>;
};

export async function prepareRemoteChatSelection(
  session: RemoteConversationSession,
  ids: readonly string[],
  signal: AbortSignal,
  options?: RemoteShareAssistantOptions,
) {
  const snapshot = await session.history.prepareSelection(ids, signal);
  signal.throwIfAborted();
  const assistant = options?.assistant;
  const digest = assistant?.remoteAvatar?.lightDigest;
  let avatarUri =
    assistant?.avatarUri ?? (digest ? options?.catalog?.peekAgentAvatarUri?.(digest) : undefined);
  if (!avatarUri && digest && options?.catalog?.readAgentAvatar) {
    try {
      avatarUri = await options.catalog.readAgentAvatar(digest, signal);
    } catch {
      signal.throwIfAborted();
      avatarUri = undefined;
    }
  }
  const assistantAvatar = await prepareExportAgentAvatar(
    { emoji: assistant?.emoji, avatarUri },
    signal,
  );
  return {
    ...snapshot,
    assistantName: snapshot.assistantName ?? assistant?.name,
    assistantAvatar,
  };
}

export function remoteChatShareTarget(
  session: RemoteConversationSession,
  options?: RemoteShareAssistantOptions,
): ChatShareTarget {
  return {
    ref: session.ref,
    prepareSelection: (ids, signal) => prepareRemoteChatSelection(session, ids, signal, options),
    readSelectableIds: async (signal) => {
      const window = await session.history.openLatest(signal);
      try {
        const ids: string[] = [];
        let page = window.initial;
        while (true) {
          ids.unshift(
            ...page.items
              .filter(
                (message) =>
                  message.completeness === 'complete' &&
                  message.display.role !== 'system' &&
                  !['pending', 'streaming'].includes(message.state),
              )
              .map((message) => message.key),
          );
          if (!page.older || ids.length > DOCUMENT_EXPORT_MAX_SECTIONS) return ids;
          page = await window.read(page.older, signal);
        }
      } finally {
        window.dispose();
      }
    },
  };
}
