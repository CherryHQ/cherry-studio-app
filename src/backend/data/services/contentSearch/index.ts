import { loggerService } from '@logger';
import { sql } from 'drizzle-orm';

import { application } from '@/backend/core/application';
import { readSqliteRows } from '@/backend/data/db/readSqliteRows';
import { toDataApiError } from '@/shared/data/api/errors';
import {
  CONTENT_SEARCH_DEFAULT_LIMIT,
  CONTENT_SEARCH_MAX_LIMIT,
  type ContentSearchQuery,
  type ContentSearchResponse,
  type SessionMessageContentSearchItem,
  SESSION_MESSAGE_SEARCH_ROLES,
} from '@/shared/data/api/schemas/search';
import { coerceSearchRole } from '@/shared/data/types/message';

import { settledTurnFilterSql } from '../utils/agentMessageTree';
import { type SearchFetchContext, searchWithCursor } from '../utils/ftsSearch';
import { timestampToISO } from '../utils/rowMappers';
import { buildSearchSnippet } from '../utils/searchSnippet';

const logger = loggerService.withContext('ContentSearchService');
const sessionMessageCursorConfig = {
  errorMessage: 'Invalid message search cursor',
  fieldMessage: 'must be a valid search cursor',
};

type SessionMessageSearchRow = {
  agentId: string;
  agentName: null | string;
  createdAt: number;
  id: string;
  role: string;
  searchableText: string;
  onActivePath?: number;
  sessionId: string;
  sessionTitle: string;
};

export class ContentSearchService {
  /**
   * Resolved per call rather than injected once, so the instance holds no
   * reference to a particular host generation and a replaced host cannot leave
   * this singleton writing to a closed connection.
   */
  private get dbService() {
    return application.get('DbService');
  }

  async search(query: ContentSearchQuery, signal?: AbortSignal): Promise<ContentSearchResponse> {
    const limit = Math.min(query.limit ?? CONTENT_SEARCH_DEFAULT_LIMIT, CONTENT_SEARCH_MAX_LIMIT);
    try {
      const result = await this.searchSessionMessages(
        {
          agentId: query.agentId,
          createdAtFrom: query.createdAtFrom,
          cursor: query.cursor,
          limit,
          q: query.q,
          sessionId: query.sessionId,
        },
        signal,
      );
      return { ...result, query: query.q };
    } catch (error) {
      signal?.throwIfAborted();
      logger.error('content search failed', error as Error);
      throw toDataApiError(error, 'content search');
    }
  }

  /** Dedicated to approved history reads. UI search keeps its own branch semantics. */
  searchVisible(
    query: ContentSearchQuery & { before: number; role?: 'user' | 'assistant' },
    signal?: AbortSignal,
  ) {
    return this.searchSessionMessages(
      {
        ...query,
        limit: Math.min(query.limit ?? CONTENT_SEARCH_DEFAULT_LIMIT, CONTENT_SEARCH_MAX_LIMIT),
      },
      signal,
      { before: query.before, role: query.role },
    );
  }

  private searchSessionMessages(
    query: {
      agentId?: string;
      createdAtFrom?: string;
      cursor?: string;
      limit: number;
      q: string;
      sessionId?: string;
    },
    signal?: AbortSignal,
    visible?: { before: number; role?: 'user' | 'assistant' },
  ) {
    const dbService = this.dbService;
    const sessionCondition = query.sessionId
      ? sql`message.session_id = ${query.sessionId}`
      : sql`1 = 1`;
    const agentCondition = query.agentId ? sql`session.agent_id = ${query.agentId}` : sql`1 = 1`;
    return searchWithCursor<SessionMessageSearchRow, SessionMessageContentSearchItem>({
      allowEmptyQuery: !!visible && !query.q,
      buildSnippet: buildSearchSnippet,
      createdAtFrom: query.createdAtFrom,
      cursor: query.cursor,
      cursorConfig: sessionMessageCursorConfig,
      fetchRows: async ({
        chunkSize,
        createdAtFromMs,
        cursor,
        ftsConditions,
      }: SearchFetchContext) => {
        const createdAtCondition =
          createdAtFromMs !== undefined
            ? sql`message.created_at >= ${createdAtFromMs}`
            : sql`1 = 1`;
        const candidates = sql`
          SELECT
            message.id,
            message.session_id AS "sessionId",
            session.name AS "sessionTitle",
            session.agent_id AS "agentId",
            agent.name AS "agentName",
            message.role,
            message.searchable_text AS "searchableText",
            message.created_at AS "createdAt"
          FROM agent_session_message message
          ${
            ftsConditions.length > 0
              ? sql`JOIN agent_session_message_fts fts ON message.fts_rowid = fts.rowid`
              : sql``
          }
          JOIN agent_session session ON session.id = message.session_id AND session.deleted_at IS NULL
          LEFT JOIN agent ON agent.id = session.agent_id AND agent.deleted_at IS NULL
          WHERE ${sessionCondition}
            AND session.owner_session_id IS NULL
            AND ${agentCondition}
            AND ${createdAtCondition}
            AND ${
              visible
                ? sql`agent.id IS NOT NULL
              AND message.created_at < ${visible.before}
              AND message.role IN ('user','assistant')
              AND ${visible.role ? sql`message.role = ${visible.role}` : sql`1=1`}
              AND ${settledTurnFilterSql(true)}`
                : sql`1=1`
            }
            AND ${ftsConditions.length > 0 ? sql.join(ftsConditions, sql` AND `) : sql`1 = 1`}
            AND ${
              cursor
                ? sql`(message.created_at, message.id) < (${cursor.createdAt}, ${cursor.id})`
                : sql`1 = 1`
            }
          ORDER BY message.created_at DESC, message.id DESC
          LIMIT ${chunkSize}
        `;
        // Walk each candidate session once per bounded chunk. Keep off-branch rows for the
        // scan cursor only, so an empty chunk cannot hide later visible matches.
        const rows = visible
          ? sql`
          WITH RECURSIVE candidates AS (${candidates}), chosen(id,parent_id) AS (
            SELECT leaf.id,leaf.parent_id
            FROM agent_session s JOIN agent_session_message leaf
              ON leaf.id=s.active_node_id AND leaf.session_id=s.id
            WHERE s.id IN (SELECT sessionId FROM candidates)
            UNION ALL
            SELECT parent.id,parent.parent_id
            FROM agent_session_message parent JOIN chosen ON parent.id=chosen.parent_id
          )
          SELECT candidates.*, id IN (SELECT id FROM chosen) AS "onActivePath"
          FROM candidates ORDER BY createdAt DESC,id DESC
        `
          : candidates;
        return dbService.withRead(
          (sqlite) => readSqliteRows<SessionMessageSearchRow>(sqlite, rows, signal),
          signal,
        );
      },
      getCursor: (row) => ({ createdAt: Number(row.createdAt), id: row.id }),
      getSearchableText: (row) =>
        (!visible || row.onActivePath) && (row.role === 'user' || row.role === 'assistant')
          ? row.searchableText
          : '',
      limit: query.limit,
      mapRow: (row, { snippet }) => ({
        item: {
          createdAt: timestampToISO(Number(row.createdAt)),
          agentId: row.agentId,
          agentName: row.agentName ?? undefined,
          messageId: row.id,
          role: coerceSearchRole(row.role, SESSION_MESSAGE_SEARCH_ROLES),
          sessionId: row.sessionId,
          sessionTitle: row.sessionTitle,
          snippet,
        },
        sort: { createdAt: Number(row.createdAt), id: row.id },
      }),
      q: query.q,
      signal,
    });
  }
}

export const contentSearchService = new ContentSearchService();
