import * as z from 'zod';

import type { RuntimeToolCall } from '../../runtime';
import { rangeFields, timeRange } from './timeRange';
import { type ApplicationContext, appTool, current, identifier, page } from './tool';

const searchSchema = z
  .strictObject({
    query: identifier.optional(),
    session_id: identifier.optional(),
    agent_id: identifier.optional(),
    role: z.enum(['user', 'assistant']).optional(),
    ...rangeFields,
    ...page,
  })
  .refine(
    (input) => input.query || input.from || input.through || input.period || input.session_id,
    'Supply keywords, a session, or a time window.',
  );
const readSchema = z
  .strictObject({
    session_id: identifier,
    message_id: identifier.optional(),
    direction: z
      .enum(['older', 'newer'])
      .optional()
      .describe('Use older with next_cursor, newer with previous_cursor.'),
    offset: z
      .int()
      .min(0)
      .optional()
      .describe('Resume a long message using its message_id and next_offset.'),
    ...page,
    ...rangeFields,
  })
  .refine((input) => !input.direction || input.cursor, 'A direction requires a cursor.')
  .refine(
    (input) => input.offset === undefined || input.message_id,
    'An offset requires an exact message.',
  )
  .refine(
    (input) => !input.message_id || !(input.cursor || input.period || input.from || input.through),
    'Choose an exact message or a time window, not both.',
  );

function historyRange(
  input: Parameters<typeof timeRange>[0],
  range: RuntimeToolCall['approvedRange'],
) {
  if (!range) return timeRange(input, 'all');
  return { from: Date.parse(range.from), before: Date.parse(range.through) + 1, range };
}

export function createHistoryTools(ctx: ApplicationContext) {
  const { services } = ctx;
  return [
    appTool(
      'history_search',
      'Search visible Cherry chat messages by keywords or local dates. Use current for the current session/Agent, omit both for all visible sessions. Check next_cursor even for empty pages.',
      searchSchema,
      async (input, signal, approvedRange) => {
        const { from, before, range } = historyRange(input, approvedRange);
        const result = await services.search.searchVisible(
          {
            q: input.query ?? '',
            createdAtFrom: new Date(from).toISOString(),
            before,
            agentId: input.agent_id && current(input.agent_id, ctx.agentId),
            sessionId: input.session_id && current(input.session_id, ctx.sessionId),
            role: input.role,
            cursor: input.cursor,
            limit: input.limit ?? 6,
          },
          signal,
        );
        return {
          status: 'ok',
          range,
          items: result.items.map((item) => ({
            session_id: item.sessionId,
            title: item.sessionTitle,
            message_id: item.messageId,
            agent_id: item.agentId,
            role: item.role ?? null,
            at: item.createdAt,
            excerpt: item.snippet,
          })),
          next_cursor: result.nextCursor ?? null,
        };
      },
      {
        preview: async (input) => ({
          ...input,
          ...timeRange(input, 'all').range,
          ...(input.through && !input.from ? { through_only: true } : {}),
          scope: input.session_id ?? input.agent_id ?? 'all_visible_chats',
          shared_with_model: 'matching_message_excerpts',
        }),
      },
    ),
    appTool(
      'history_read',
      'Read visible conversation text around one exact message or in a date window. Only read context needed to answer. Use history_search for candidates.',
      readSchema,
      async (input, signal, approvedRange) => {
        const id = current(input.session_id, ctx.sessionId);
        const session = await services.sessions.listForTools({ id, limit: 1 }, signal);
        if (!session.items.length)
          return { status: 'requires_user_action', reason: 'session_unavailable' };
        const limit = input.offset === undefined ? (input.limit ?? 5) : 1;
        const { from, before, range } = historyRange(input, approvedRange);
        const pageResult = await services.messages.listByCursor(
          id,
          {
            aroundMessageId: input.message_id,
            aroundMode: input.message_id ? 'exact' : undefined,
            cursor: input.cursor,
            direction: input.direction,
            limit,
            settledOnly: true,
            deferToolOutputs: true,
          },
          signal,
          input.message_id ? undefined : { from, before },
        );
        if (input.message_id && !pageResult.items.some((row) => row.id === input.message_id)) {
          return { status: 'requires_user_action', reason: 'message_not_on_visible_branch' };
        }
        const items = pageResult.items.flatMap((row) => {
          if (row.role !== 'user' && row.role !== 'assistant') return [];
          if (input.offset !== undefined && row.id !== input.message_id) return [];
          const offset = input.offset ?? 0;
          const text = row.parts
            .flatMap((part) => (part.type === 'text' ? [part.text] : []))
            .join('\n');
          return [
            {
              message_id: row.id,
              role: row.role,
              at: row.createdAt,
              state: row.status,
              text: text.slice(offset, offset + 1600),
              truncated: text.length > offset + 1600,
              next_offset: text.length > offset + 1600 ? offset + 1600 : null,
            },
          ];
        });
        return {
          status: 'ok',
          session_id: id,
          range: input.message_id ? null : range,
          items,
          next_cursor: pageResult.nextCursor ?? null,
          previous_cursor: pageResult.previousCursor ?? null,
        };
      },
      {
        preview: async (input) => ({
          ...input,
          session_id: current(input.session_id, ctx.sessionId),
          ...(input.message_id ? {} : timeRange(input, 'all').range),
          ...(input.through && !input.from ? { through_only: true } : {}),
          shared_with_model: 'conversation_text',
        }),
      },
    ),
  ];
}
