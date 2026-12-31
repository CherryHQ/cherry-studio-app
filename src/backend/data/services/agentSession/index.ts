import { and, eq, isNull, sql } from 'drizzle-orm';

import { application } from '@/backend/core/application';
import { publishDataApiChanges } from '@/backend/data/dataApiChanges';
import { readSqliteRows } from '@/backend/data/db/readSqliteRows';
import {
  agentSessionTable,
  agentTable,
  monotonicUpdateTimestamp,
  userModelTable,
} from '@/backend/data/db/schemas';
import { DataApiErrorFactory } from '@/shared/data/api/errors';
import {
  type AgentSessionEntity,
  type ListAgentSessionsQueryParams,
  ListAgentSessionsQuerySchema,
} from '@/shared/data/api/schemas/agentSessions';
import type { CursorPaginationResponse } from '@/shared/data/api/types';
import type { UniqueModelId } from '@/shared/data/types/model';

import { assertAgentModelAllowed } from '../managedResources';
import { toAgentSessionEntity, type AgentSessionViewRow } from '../utils/agentSessionRows';
import {
  asNumericKey,
  decodeListCursor,
  encodeCursor,
  keysetOrdering,
} from '../utils/keysetCursor';

const DEFAULT_LIMIT = 50;

type SessionCatalogRow = Omit<AgentSessionViewRow, 'isNameManuallyEdited'> & {
  isNameManuallyEdited: number;
  hasChildren: number;
};
type SessionListRow = SessionCatalogRow & {
  catalogActivityAt: number;
};

const sessionColumns = sql`agent_session.id, agent_id AS "agentId", name, model,
  is_name_manually_edited AS "isNameManuallyEdited",
  last_activity_at AS "lastActivityAt", created_at AS "createdAt", updated_at AS "updatedAt",
  runtime_revision AS "runtimeRevision", active_node_id AS "activeNodeId",
  forked_from_session_id AS "forkedFromSessionId", fork_boundary_message_id AS "forkBoundaryMessageId",
  workspace_folder_id AS "workspaceFolderId"`;
const hasChildren = sql`EXISTS (
  SELECT 1 FROM agent_session AS child
  WHERE child.forked_from_session_id = agent_session.id AND child.deleted_at IS NULL
)`;

function toCatalogEntity(row: SessionCatalogRow): AgentSessionEntity {
  return {
    ...toAgentSessionEntity({ ...row, isNameManuallyEdited: Boolean(row.isNameManuallyEdited) }),
    hasChildren: Boolean(row.hasChildren),
  };
}

/** Durable session metadata. Live turn state stays in the Agent Host. */
export class AgentSessionService {
  async getById(id: string): Promise<AgentSessionEntity> {
    const [row] = await application.get('DbService').withReadDb((db) =>
      db
        .select()
        .from(agentSessionTable)
        .where(and(eq(agentSessionTable.id, id), isNull(agentSessionTable.deletedAt)))
        .limit(1),
    );
    if (!row) {
      throw DataApiErrorFactory.notFound('AgentSession', id);
    }
    return toAgentSessionEntity(row);
  }

  /** Safe projection of top-level sessions, including trash entries restored individually. */
  async listForTools(
    input: {
      id?: string;
      agentId?: string;
      trash?: boolean;
      query?: string;
      from?: number;
      before?: number;
      cursor?: string;
      limit: number;
    },
    signal?: AbortSignal,
  ) {
    const s = agentSessionTable;
    const sort = input.trash ? s.deletedAt : s.lastActivityAt;
    const ordering = keysetOrdering(sort, s.id, { major: 'desc', tie: 'desc' });
    const cursor = decodeListCursor(input.cursor, asNumericKey, 'agent-tool-sessions');
    if (input.cursor && !cursor)
      throw DataApiErrorFactory.validation({ cursor: ['Invalid cursor'] });
    const rows = await application.get('DbService').withReadDb(
      (db) =>
        db
          .select({
            id: s.id,
            agentId: s.agentId,
            name: s.name,
            model: s.model,
            workspaceFolderId: s.workspaceFolderId,
            updatedAt: s.updatedAt,
            lastActivityAt: s.lastActivityAt,
            deletedAt: s.deletedAt,
            ownerDeletedAt: agentTable.deletedAt,
            hasForks: sql<number>`${hasChildren}`,
          })
          .from(s)
          .innerJoin(agentTable, eq(s.agentId, agentTable.id))
          .where(
            and(
              isNull(s.ownerSessionId),
              isNull(s.trashedWith),
              isNull(agentTable.purgedAt),
              input.trash
                ? sql`${s.deletedAt} IS NOT NULL`
                : and(isNull(s.deletedAt), isNull(agentTable.deletedAt)),
              input.id ? eq(s.id, input.id) : undefined,
              input.agentId ? eq(s.agentId, input.agentId) : undefined,
              input.query ? sql`instr(lower(${s.name}),lower(${input.query}))>0` : undefined,
              input.from !== undefined ? sql`${sort} >= ${input.from}` : undefined,
              input.before !== undefined ? sql`${sort} < ${input.before}` : undefined,
              cursor ? ordering.where(cursor) : undefined,
            ),
          )
          .orderBy(...ordering.orderBy)
          .limit(input.limit + 1),
      signal,
    );
    const items = rows.slice(0, input.limit);
    const tail = items.at(-1);
    return {
      items,
      nextCursor:
        rows.length > input.limit && tail
          ? encodeCursor(tail.deletedAt ?? tail.lastActivityAt, tail.id)
          : null,
    };
  }

  async setModel(
    id: string,
    model: UniqueModelId | null,
    expected?: string | null,
  ): Promise<AgentSessionEntity> {
    const row = await application.get('DbService').withWriteTx(async (tx) => {
      const [current] = await tx
        .select({ session: agentSessionTable, agent: agentTable })
        .from(agentSessionTable)
        .innerJoin(agentTable, eq(agentSessionTable.agentId, agentTable.id))
        .where(
          and(
            eq(agentSessionTable.id, id),
            isNull(agentSessionTable.deletedAt),
            isNull(agentTable.deletedAt),
          ),
        )
        .limit(1);
      if (!current) throw DataApiErrorFactory.notFound('AgentSession', id);
      if (
        expected !== undefined &&
        (current.session.ownerSessionId !== null || current.session.model !== expected)
      ) {
        throw DataApiErrorFactory.conflict('Session model changed.');
      }
      if (current.session.model === model) return current.session;
      if (model !== null) {
        assertAgentModelAllowed(current.agent, model);
        const [registered] = await tx
          .select({ id: userModelTable.id })
          .from(userModelTable)
          .where(eq(userModelTable.id, model))
          .limit(1);
        if (!registered)
          throw DataApiErrorFactory.validation({ model: ['Model is not registered.'] });
      }
      const [updated] = await tx
        .update(agentSessionTable)
        .set({ model, updatedAt: monotonicUpdateTimestamp(agentSessionTable.updatedAt) })
        .where(eq(agentSessionTable.id, id))
        .returning();
      return updated;
    });
    publishDataApiChanges([
      '/agent-sessions',
      `/agent-sessions/${id}`,
      `/agents/${row.agentId}/sessions`,
    ]);
    return toAgentSessionEntity(row);
  }

  /** One metadata read restores the path to a selected conversation, without opening transcripts. */
  async getPath(id: string, signal?: AbortSignal): Promise<AgentSessionEntity[]> {
    const rows = await application.get('DbService').withRead(
      (sqlite) =>
        readSqliteRows<SessionCatalogRow>(
          sqlite,
          sql`
        WITH RECURSIVE ancestors(id, depth) AS (
          SELECT id, 0 FROM agent_session WHERE id = ${id} AND deleted_at IS NULL
          UNION ALL
          SELECT parent.id, ancestors.depth + 1
          FROM ancestors
          JOIN agent_session AS child ON child.id = ancestors.id
          JOIN agent_session AS parent
            ON parent.id = child.forked_from_session_id AND parent.deleted_at IS NULL
        )
        SELECT ${sessionColumns}, ${hasChildren} AS "hasChildren"
        FROM agent_session JOIN ancestors ON ancestors.id = agent_session.id
        WHERE agent_session.deleted_at IS NULL
        ORDER BY ancestors.depth DESC
      `,
          signal,
        ),
      signal,
    );
    if (!rows.length) throw DataApiErrorFactory.notFound('AgentSession', id);
    return rows.map(toCatalogEntity);
  }

  async listByCursor(
    params: ListAgentSessionsQueryParams = {},
    signal?: AbortSignal,
  ): Promise<CursorPaginationResponse<AgentSessionEntity>> {
    const query = ListAgentSessionsQuerySchema.parse(params);
    const limit = query.limit ?? DEFAULT_LIMIT;
    const cursor = decodeListCursor(query.cursor, asNumericKey, 'agent-sessions');
    const grouped = query.groupBy === 'root';
    const globalRoots = grouped && !query.agentId && !query.parentSessionId;
    const activity = grouped
      ? agentSessionTable.familyLastActivityAt
      : agentSessionTable.lastActivityAt;
    const sortKey = query.parentSessionId ? agentSessionTable.createdAt : activity;
    const ordering = keysetOrdering(sortKey, agentSessionTable.id, {
      major: query.parentSessionId ? 'asc' : 'desc',
      tie: query.parentSessionId ? 'asc' : 'desc',
    });
    const condition = and(
      isNull(agentSessionTable.deletedAt),
      isNull(agentSessionTable.ownerSessionId),
      query.agentId ? eq(agentSessionTable.agentId, query.agentId) : undefined,
      grouped ? sql`${agentSessionTable.forkedFromSessionId} IS NULL` : undefined,
      query.parentSessionId
        ? eq(agentSessionTable.forkedFromSessionId, query.parentSessionId)
        : undefined,
      query.q
        ? sql`${agentSessionTable.name} LIKE ${`%${query.q.replace(/[\\%_]/g, '\\$&')}%`} ESCAPE '\\'`
        : undefined,
      cursor ? ordering.where(cursor) : undefined,
    );
    const rows = await application.get('DbService').withRead(
      (sqlite) =>
        readSqliteRows<SessionListRow>(
          sqlite,
          sql`
        SELECT ${sessionColumns}, ${sortKey} AS "catalogActivityAt", ${hasChildren} AS "hasChildren"
        FROM ${agentSessionTable}
        ${globalRoots ? sql`INDEXED BY agent_session_root_family_activity_idx` : sql``}
        WHERE ${condition ?? sql`1 = 1`}
        ORDER BY ${sql.join(ordering.orderBy, sql`, `)}
        LIMIT ${limit + 1}
      `,
          signal,
        ),
      signal,
    );

    const pageRows = rows.slice(0, limit);
    const items = pageRows.map(toCatalogEntity);
    const tail = pageRows.at(-1);
    return {
      items,
      ...(rows.length > limit && tail
        ? { nextCursor: encodeCursor(tail.catalogActivityAt, tail.id) }
        : {}),
    };
  }
}

export const agentSessionService = new AgentSessionService();
