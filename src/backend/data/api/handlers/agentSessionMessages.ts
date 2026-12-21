import type { AgentSessionMessageService } from '@/backend/data/services/AgentSessionMessageService';
import {
  type AgentSessionMessageSchemas,
  type AgentTranscriptSelection,
  AgentTranscriptSelectionSchema,
  AgentToolOutputParamsSchema,
  AgentToolOutputQuerySchema,
  ListAgentSessionMessagesQuerySchema,
  SaveAgentMessageTranslationSchema,
} from '@/shared/data/api/schemas/agentSessionMessages';
import type { ApiHandler, HandlersFor } from '@/shared/data/api/types';

import type { AgentAvatars } from './agents';

export function createAgentSessionMessageHandlers(
  service: Pick<
    AgentSessionMessageService,
    | 'listByCursor'
    | 'readResources'
    | 'readToolOutput'
    | 'readSelection'
    | 'readTranscript'
    | 'readTurns'
    | 'readBackupTurnStats'
    | 'saveTranslation'
  >,
  avatars?: Pick<AgentAvatars, 'resolveUri'>,
): HandlersFor<AgentSessionMessageSchemas> {
  const withAvatarUri = async (
    result: AgentTranscriptSelection,
    signal?: AbortSignal,
  ): Promise<AgentTranscriptSelection> => {
    if (!avatars || !result.assistantAvatar) return result;
    const assistantAvatarUri = (await avatars.resolveUri(result.assistantAvatar)) ?? undefined;
    signal?.throwIfAborted();
    return assistantAvatarUri ? { ...result, assistantAvatarUri } : result;
  };
  const readToolOutput: ApiHandler<
    '/agent-sessions/:sessionId/messages/:messageId/tool-outputs/:toolCallId',
    'GET'
  > = async ({ params, query, signal }) => {
    signal?.throwIfAborted();
    const lookup = {
      ...AgentToolOutputParamsSchema.parse(params),
      ...AgentToolOutputQuerySchema.parse(query ?? {}),
    };
    const result = await service.readToolOutput(lookup, ...(signal ? [signal] : []));
    signal?.throwIfAborted();
    return result;
  };
  return {
    '/agent-sessions/backup-turn-stats': {
      GET: async ({ query, signal }) => {
        signal?.throwIfAborted();
        const stats = await service.readBackupTurnStats(query?.sessionId, signal);
        signal?.throwIfAborted();
        return stats;
      },
    },
    '/agent-sessions/:sessionId/messages/:messageId/tool-outputs/:toolCallId': {
      GET: readToolOutput,
    },
    '/agent-sessions/:sessionId/messages/:messageId/tool-outputs': {
      GET: (input) => readToolOutput({ ...input, params: { ...input.params, toolCallId: '' } }),
    },
    '/agent-sessions/:sessionId/messages/resources': {
      GET: async ({ params, signal }) => {
        signal?.throwIfAborted();
        const result = await service.readResources(params.sessionId, ...(signal ? [signal] : []));
        signal?.throwIfAborted();
        return result;
      },
    },
    '/agent-sessions/:sessionId/messages/transcript': {
      GET: async ({ params, signal }) => {
        signal?.throwIfAborted();
        const result = await service.readTranscript(params.sessionId, ...(signal ? [signal] : []));
        signal?.throwIfAborted();
        return withAvatarUri(result, signal);
      },
    },
    '/agent-sessions/:sessionId/messages/turns': {
      GET: async ({ params, signal }) => {
        signal?.throwIfAborted();
        const result = await service.readTurns(params.sessionId, ...(signal ? [signal] : []));
        signal?.throwIfAborted();
        return result;
      },
    },
    '/agent-sessions/:sessionId/messages/:messageId/translations': {
      PATCH: async ({ params, body }) =>
        service.saveTranslation(
          params.sessionId,
          params.messageId,
          SaveAgentMessageTranslationSchema.parse(body),
        ),
    },
    '/agent-sessions/:sessionId/messages/selection': {
      GET: async ({ params, query, signal }) => {
        signal?.throwIfAborted();
        const result = await service.readSelection(
          params.sessionId,
          AgentTranscriptSelectionSchema.parse(query).ids,
          ...(signal ? [signal] : []),
        );
        signal?.throwIfAborted();
        return withAvatarUri(result, signal);
      },
    },
    '/agent-sessions/:sessionId/messages': {
      GET: async ({ params, query, signal }) => {
        signal?.throwIfAborted();
        const result = await service.listByCursor(
          params.sessionId,
          ListAgentSessionMessagesQuerySchema.parse(query ?? {}),
          ...(signal ? [signal] : []),
        );
        signal?.throwIfAborted();
        return result;
      },
    },
  };
}
