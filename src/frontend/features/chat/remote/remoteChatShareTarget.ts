import type {
  AgentSummary,
  CatalogCursor,
  ConversationCatalog,
} from '@/frontend/appShell/conversation';
import {
  selectRemoteAgentAvatarDigest,
  type RemoteConversationSession,
} from '@/frontend/appShell/conversation/remote';
import { DOCUMENT_EXPORT_MAX_SECTIONS } from '@/shared/contracts/documentExport';
import { getScheduledRunReportOnlyPart } from '@/shared/data/types/scheduledRunReport';

import type { ChatShareTarget } from '../share/chatShareTarget';
import { prepareExportAgentAvatar } from '../share/prepareExportAgentAvatar';

const MAX_AGENT_CATALOG_PAGES = 20;

export type RemoteShareAssistantInfo = Pick<AgentSummary, 'emoji' | 'name' | 'remoteAvatar'> & {
  avatarUri?: string;
};

export type RemoteShareContext = {
  agentId?: string;
  assistant?: RemoteShareAssistantInfo;
  colorScheme?: 'light' | 'dark';
};

export type RemoteShareAssistantOptions = RemoteShareContext & {
  catalog?: Pick<ConversationCatalog, 'listAgents' | 'peekAgentAvatarUri' | 'readAgentAvatar'>;
  readContext?: () => RemoteShareContext;
};

export async function prepareRemoteChatSelection(
  session: RemoteConversationSession,
  ids: readonly string[],
  signal: AbortSignal,
  options?: RemoteShareAssistantOptions,
) {
  const snapshot = await session.history.prepareSelection(ids, signal);
  signal.throwIfAborted();
  const context = options?.readContext?.() ?? options;
  const colorScheme = context?.colorScheme ?? 'light';
  let assistant = context?.assistant;
  const agentId = context?.agentId ?? session.state?.getSnapshot?.().agentId;
  if (!assistant && agentId && options?.catalog?.listAgents) {
    assistant = await findRemoteAgentInCatalog(options.catalog, agentId, signal);
  }
  const assistantAvatar = await prepareRemoteAssistantAvatar(
    assistant,
    colorScheme,
    options?.catalog,
    signal,
  );
  return {
    ...snapshot,
    assistantName: snapshot.assistantName ?? assistant?.name,
    assistantAvatar,
  };
}

async function findRemoteAgentInCatalog(
  catalog: Pick<ConversationCatalog, 'listAgents'>,
  agentId: string,
  signal: AbortSignal,
): Promise<RemoteShareAssistantInfo | undefined> {
  let cursor: CatalogCursor | undefined;
  const visited = new Set<string>();
  try {
    for (let pageIndex = 0; pageIndex < MAX_AGENT_CATALOG_PAGES; pageIndex += 1) {
      const page = await catalog.listAgents(cursor, signal);
      signal.throwIfAborted();
      const matched = page.items.find((item) => item.id === agentId);
      if (matched) {
        return {
          emoji: matched.emoji,
          name: matched.name,
          remoteAvatar: matched.remoteAvatar,
        };
      }
      if (!page.next || visited.has(page.next)) break;
      visited.add(page.next);
      cursor = page.next;
    }
  } catch {
    signal.throwIfAborted();
  }
  return undefined;
}

async function prepareRemoteAssistantAvatar(
  assistant: RemoteShareAssistantInfo | undefined,
  colorScheme: 'light' | 'dark',
  catalog: Pick<ConversationCatalog, 'peekAgentAvatarUri' | 'readAgentAvatar'> | undefined,
  signal: AbortSignal,
) {
  const attemptedUris = new Set<string>();
  const tryImageUri = async (uri: string | undefined) => {
    if (!uri || attemptedUris.has(uri)) return undefined;
    attemptedUris.add(uri);
    const prepared = await prepareExportAgentAvatar(
      { emoji: assistant?.emoji, avatarUri: uri },
      signal,
    );
    return prepared.kind === 'image' ? prepared : undefined;
  };
  const preloaded = await tryImageUri(assistant?.avatarUri);
  if (preloaded) return preloaded;

  const primaryDigest = selectRemoteAgentAvatarDigest(assistant?.remoteAvatar, colorScheme);
  const fallbackDigest = assistant?.remoteAvatar?.lightDigest;
  const digests: string[] = [];
  if (!assistant?.avatarUri && primaryDigest) digests.push(primaryDigest);
  if (fallbackDigest && fallbackDigest !== primaryDigest) digests.push(fallbackDigest);

  for (const digest of digests) {
    let uri = catalog?.peekAgentAvatarUri?.(digest);
    if (!uri && catalog?.readAgentAvatar) {
      try {
        uri = await catalog.readAgentAvatar(digest, signal);
        signal.throwIfAborted();
      } catch {
        signal.throwIfAborted();
      }
    }
    const prepared = await tryImageUri(uri);
    if (prepared) return prepared;
  }
  return prepareExportAgentAvatar({ emoji: assistant?.emoji, avatarUri: undefined }, signal);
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
                  !getScheduledRunReportOnlyPart(
                    message.display.role,
                    message.display.data.parts,
                  ) &&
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
