import * as z from 'zod';

import {
  AgentReadToolOutputInputSchema,
  type AgentMessageView,
  type AgentSessionView,
  type AgentToolOutputDetail,
} from '@/shared/contracts/agent';
import type { CursorPaginationResponse } from '@/shared/data/api/types';
import {
  MessageTranslationResultSchema,
  MessageTranslationsSchema,
  type MessageTranslations,
} from '@/shared/data/types/messageTranslation';
import { APP_LANGUAGES } from '@/shared/utils/languages';

export const AGENT_SESSION_MESSAGES_DEFAULT_LIMIT = 50;
export const AGENT_SESSION_MESSAGES_MAX_LIMIT = 200;

/**
 * Items always remain newest-first. nextCursor continues toward older messages;
 * previousCursor is read with direction=newer. An initial aroundMessageId page
 * contains the target and its neighbors, bounded by limit in total.
 * ids resolves a bounded selection in the same order, without pagination.
 * settledOnly excludes unsettled rows and their entire turn before pagination; live observation
 * supplies the active turn separately from these persisted history pages.
 */
export const ListAgentSessionMessagesQuerySchema = z
  .strictObject({
    aroundMode: z.literal('exact').optional(),
    aroundMessageId: z.string().min(1).optional(),
    cursor: z.string().min(1).optional(),
    deferToolOutputs: z
      .union([z.boolean(), z.enum(['true', 'false']).transform((value) => value === 'true')])
      .optional(),
    direction: z.enum(['older', 'newer']).optional(),
    limit: z.coerce.number().int().positive().max(AGENT_SESSION_MESSAGES_MAX_LIMIT).optional(),
    settledOnly: z.boolean().optional(),
    ids: z
      .union([
        z
          .string()
          .min(1)
          .transform((id) => [id]),
        z.array(z.string().min(1)).min(1).max(AGENT_SESSION_MESSAGES_MAX_LIMIT),
      ])
      .optional(),
  })
  .refine(
    (query) =>
      !query.ids ||
      (!query.aroundMessageId &&
        !query.cursor &&
        !query.direction &&
        !query.limit &&
        query.settledOnly === undefined),
    {
      message: 'ids cannot be combined with window or pagination options',
      path: ['ids'],
    },
  )
  .refine((query) => !query.aroundMessageId || (!query.cursor && !query.direction), {
    message: 'aroundMessageId cannot be combined with cursor or direction',
    path: ['aroundMessageId'],
  })
  .refine(
    (query) =>
      !query.aroundMode ||
      Boolean(query.aroundMessageId && !query.ids && !query.cursor && !query.direction),
    { message: 'Exact mode requires only an around target.', path: ['aroundMode'] },
  )
  .refine((query) => query.direction !== 'newer' || Boolean(query.cursor), {
    message: 'Newer pagination requires a cursor',
    path: ['cursor'],
  });
export type ListAgentSessionMessagesQueryParams = z.input<
  typeof ListAgentSessionMessagesQuerySchema
>;
export type ListAgentSessionMessagesQuery = z.output<typeof ListAgentSessionMessagesQuerySchema>;

export type AgentSessionMessagePage = CursorPaginationResponse<AgentMessageView> & {
  previousCursor?: string;
};

export const SaveAgentMessageTranslationSchema = z.strictObject({
  sourceHash: MessageTranslationsSchema.shape.sourceHash,
  language: z.enum(APP_LANGUAGES.map(({ value }) => value)),
  content: MessageTranslationResultSchema.shape.content,
});
export type SaveAgentMessageTranslation = z.infer<typeof SaveAgentMessageTranslationSchema>;

export const AgentTranscriptSelectionSchema = z.strictObject({
  ids: z.array(z.string().min(1)).min(1).max(128),
});
export type AgentTranscriptSelection = {
  assistantName?: string;
  assistantAvatar?: string | null;
  assistantAvatarUri?: string | null;
  session: AgentSessionView;
  messages: AgentMessageView[];
};

export type AgentSessionTurns = {
  activeNodeId: string | null;
  items: { id: string; preview: string }[];
};

export type AgentSessionResourceDispatch = {
  messageId: string;
  toolCallId: string;
  input: unknown;
  output: unknown;
};

export type AgentSessionResourceFile = { fileEntryId: string };

export type AgentSessionResources = {
  dispatches: AgentSessionResourceDispatch[];
  files: AgentSessionResourceFile[];
};

export const AgentToolOutputParamsSchema = AgentReadToolOutputInputSchema.omit({ partId: true });
export const AgentToolOutputQuerySchema = AgentReadToolOutputInputSchema.pick({ partId: true });

type AgentToolOutputGet = {
  params: z.input<typeof AgentToolOutputParamsSchema>;
  query?: z.input<typeof AgentToolOutputQuerySchema>;
  response: AgentToolOutputDetail;
};

export type BackupTurnStats = { totalUserTurns: number; sessionUserTurns: number };

export type AgentSessionMessageSchemas = {
  '/agent-sessions/backup-turn-stats': {
    GET: { query?: { sessionId?: string }; response: BackupTurnStats };
  };
  '/agent-sessions/:sessionId/messages/:messageId/tool-outputs/:toolCallId': {
    GET: AgentToolOutputGet;
  };
  // Data API paths drop empty segments, including an empty legacy tool call ID.
  '/agent-sessions/:sessionId/messages/:messageId/tool-outputs': {
    GET: Omit<AgentToolOutputGet, 'params'> & {
      params: Omit<AgentToolOutputGet['params'], 'toolCallId'>;
    };
  };
  '/agent-sessions/:sessionId/messages/resources': {
    GET: {
      params: { sessionId: string };
      response: AgentSessionResources;
    };
  };
  '/agent-sessions/:sessionId/messages/transcript': {
    GET: {
      params: { sessionId: string };
      response: AgentTranscriptSelection;
    };
  };
  '/agent-sessions/:sessionId/messages/turns': {
    GET: {
      params: { sessionId: string };
      response: AgentSessionTurns;
    };
  };
  '/agent-sessions/:sessionId/messages/:messageId/translations': {
    PATCH: {
      params: { sessionId: string; messageId: string };
      body: SaveAgentMessageTranslation;
      response: MessageTranslations;
    };
  };
  '/agent-sessions/:sessionId/messages/selection': {
    GET: {
      params: { sessionId: string };
      query: z.input<typeof AgentTranscriptSelectionSchema>;
      response: AgentTranscriptSelection;
    };
  };
  '/agent-sessions/:sessionId/messages': {
    GET: {
      params: { sessionId: string };
      query?: ListAgentSessionMessagesQueryParams;
      response: AgentSessionMessagePage;
    };
  };
};
