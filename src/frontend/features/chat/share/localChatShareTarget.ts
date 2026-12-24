import type { ConversationCitationReader } from '@/frontend/appShell/conversation';
import { toAgentMessageDisplayParts } from '@/frontend/components/Message/agentParts';
import { citationIds, collectCitationSources } from '@/frontend/utils/messageCitations';
import { DOCUMENT_EXPORT_MAX_SECTIONS } from '@/shared/contracts/documentExport';
import type { AgentTranscriptSelection } from '@/shared/data/api/schemas/agentSessionMessages';
import type { ApiClient } from '@/shared/data/api/types';
import { isManagedAgentAvatar } from '@/shared/data/types/agentAvatar';

import { resolveMessageModel } from '../runtime/agentMessageProjection';
import type { ChatShareTarget } from './chatShareTarget';
import { prepareExportAgentAvatar } from './prepareExportAgentAvatar';

type LocalShareClient = Pick<ApiClient, 'get'>;

export function localChatShareTarget(
  api: LocalShareClient,
  sessionId: string,
  readCitations?: ConversationCitationReader,
): ChatShareTarget {
  return {
    ref: { source: { kind: 'local' }, sessionId },
    readSelectableIds: async (signal) => {
      const ids: string[] = [];
      let cursor: string | undefined;
      do {
        const page = await api.get(`/agent-sessions/${sessionId}/messages`, {
          query: { cursor, limit: DOCUMENT_EXPORT_MAX_SECTIONS + 1 },
          signal,
        });
        ids.push(
          ...page.items
            .filter(
              (message) =>
                message.role !== 'system' && !['pending', 'streaming'].includes(message.status),
            )
            .map((message) => message.id),
        );
        cursor = page.nextCursor;
      } while (cursor && ids.length <= DOCUMENT_EXPORT_MAX_SECTIONS);
      return ids.toReversed();
    },
    prepareSelection: async (ids, signal) => {
      const snapshot = await api.get(`/agent-sessions/${sessionId}/messages/selection`, {
        query: { ids: [...ids] },
        signal,
      });
      const [messages, assistantAvatar] = await Promise.all([
        Promise.all(
          snapshot.messages.map(async (message) => {
            const parts = toAgentMessageDisplayParts(message.parts).parts ?? [];
            const known = collectCitationSources(parts);
            const missing = citationIds(parts).filter((id) => !known.has(id));
            return {
              ...message,
              modelName: resolveMessageModel(message)?.name,
              citationSources: missing.length
                ? await readCitations?.(message.id, missing, signal)
                : undefined,
            };
          }),
        ),
        prepareSelectionAvatar(api, snapshot, signal),
      ]);
      return {
        title: snapshot.session.name,
        assistantName: snapshot.assistantName,
        assistantAvatar,
        messages,
      };
    },
  };
}

async function prepareSelectionAvatar(
  api: LocalShareClient,
  snapshot: AgentTranscriptSelection,
  signal: AbortSignal,
) {
  const prepared = await prepareExportAgentAvatar(
    {
      avatar: snapshot.assistantAvatar,
      avatarUri: snapshot.assistantAvatarUri,
    },
    signal,
  );
  // If a managed avatar file rotated during preparation, refresh once from the Agent record.
  if (
    prepared.kind !== 'image' &&
    isManagedAgentAvatar(snapshot.assistantAvatar) &&
    snapshot.session.agentId
  ) {
    try {
      const latest = await api.get(`/agents/${snapshot.session.agentId}`, { signal });
      signal.throwIfAborted();
      return await prepareExportAgentAvatar(
        { avatar: latest.avatar, avatarUri: latest.avatarUri },
        signal,
      );
    } catch {
      signal.throwIfAborted();
    }
  }
  return prepared;
}
