import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';

import { publishDataApiChanges } from '@/backend/data/dataApiChanges';
import type { Database, DbService } from '@/backend/data/db/DbService';
import { readSqliteRows } from '@/backend/data/db/readSqliteRows';
import {
  agentSessionMessageTable,
  agentSessionTable,
  agentTable,
  appStateTable,
  INITIAL_AGENT_RETIRED_KEY,
  LOCAL_AGENT_SEEDED_KEY,
  monotonicUpdateTimestamp,
} from '@/backend/data/db/schemas';
import { DataApiErrorFactory } from '@/shared/data/api/errors';
import {
  TrashQuerySchema,
  type TrashFilter,
  type TrashItem,
  type TrashKind,
  type TrashSummary,
} from '@/shared/data/api/schemas/trash';

import {
  asNumericKey,
  decodeListCursor,
  encodeCursor,
  keysetOrdering,
} from '../utils/keysetCursor';

type TrashSqlRow = {
  id: string;
  kind: TrashKind;
  title: string;
  deletedAt: number;
  size: number;
  thumbnailEntryId: string | null;
  avatar: string | null;
  subtitle: string | null;
  sessionCount: number;
};

const trashRows = sql`(
  SELECT id, 'file' AS kind, name AS title, deleted_at,
    (SELECT coalesce(sum(size), 0) FROM file_entry WHERE library_file_id = library_file.id) AS size,
    current_entry_id AS thumbnail_entry_id,
    NULL AS avatar,
    NULL AS subtitle,
    0 AS session_count
    FROM library_file WHERE deleted_at IS NOT NULL AND trashed_with IS NULL
  UNION ALL
  SELECT id, 'folder' AS kind, name AS title, deleted_at,
    (SELECT coalesce(sum(size), 0) FROM file_entry WHERE trashed_with = file_folder.id) AS size,
    NULL AS thumbnail_entry_id,
    NULL AS avatar,
    NULL AS subtitle,
    0 AS session_count
    FROM file_folder WHERE deleted_at IS NOT NULL AND trashed_with IS NULL
  UNION ALL
  SELECT session.id, 'session' AS kind, session.name AS title, session.deleted_at,
    0 AS size,
    NULL AS thumbnail_entry_id,
    NULL AS avatar,
    agent.name AS subtitle,
    0 AS session_count
    FROM agent_session AS session
    LEFT JOIN agent ON agent.id = session.agent_id
    WHERE session.deleted_at IS NOT NULL AND session.trashed_with IS NULL AND session.owner_session_id IS NULL
  UNION ALL
  SELECT agent.id, 'agent' AS kind, agent.name AS title, agent.deleted_at,
    0 AS size,
    NULL AS thumbnail_entry_id,
    agent.avatar AS avatar,
    NULL AS subtitle,
    (SELECT count(*) FROM agent_session WHERE trashed_with = agent.id AND owner_session_id IS NULL) AS session_count
    FROM agent WHERE agent.deleted_at IS NOT NULL AND agent.purged_at IS NULL
) AS trashed`;

const trashSelect = sql`
  id, kind, title, deleted_at AS "deletedAt", size, thumbnail_entry_id AS "thumbnailEntryId",
  avatar, subtitle, session_count AS "sessionCount"
`;

function toTrashItem(row: TrashSqlRow): TrashItem {
  const base: TrashItem = {
    id: row.id,
    kind: row.kind,
    thumbnailEntryId: row.thumbnailEntryId,
    title: row.title,
    deletedAt: Number(row.deletedAt),
    size: Number(row.size),
  };
  if (row.kind === 'session') {
    return { ...base, subtitle: row.subtitle };
  }
  if (row.kind === 'agent') {
    return {
      ...base,
      avatar: row.avatar,
      avatarUri: null,
      sessionCount: Number(row.sessionCount),
    };
  }
  return base;
}

function filterCondition(filter?: TrashFilter) {
  if (!filter || filter === 'all') return undefined;
  if (filter === 'files') return sql`kind IN ('file', 'folder')`;
  return sql`kind = ${filter}`;
}

const SQLITE_IN_CHUNK_SIZE = 500;

async function recordPurgedLocalAgentStateTx(tx: Database, agentId: string): Promise<void> {
  const now = Date.now();
  const [earliest] = await tx
    .select({ id: agentTable.id })
    .from(agentTable)
    .where(isNull(agentTable.managedRemoteId))
    .orderBy(asc(agentTable.createdAt), asc(agentTable.id))
    .limit(1);
  const keys =
    earliest?.id === agentId
      ? [LOCAL_AGENT_SEEDED_KEY, INITIAL_AGENT_RETIRED_KEY]
      : [LOCAL_AGENT_SEEDED_KEY];
  await tx
    .insert(appStateTable)
    .values(
      keys.map((key) => ({
        key,
        value: true,
        createdAt: now,
        updatedAt: now,
      })),
    )
    .onConflictDoNothing({ target: appStateTable.key });
}

async function hardDeleteSessionsTx(tx: Database, sessionIds: readonly string[]): Promise<void> {
  for (let offset = 0; offset < sessionIds.length; offset += SQLITE_IN_CHUNK_SIZE) {
    const chunk = sessionIds.slice(offset, offset + SQLITE_IN_CHUNK_SIZE);
    await tx
      .update(agentSessionTable)
      .set({
        forkBoundaryMessageId: null,
        forkedFromSessionId: null,
        updatedAt: monotonicUpdateTimestamp(agentSessionTable.updatedAt),
      })
      .where(inArray(agentSessionTable.forkedFromSessionId, chunk));
    // Break the message tree first (including owned private subagents) so deep transcripts
    // cannot exceed SQLite's recursive trigger limit when deleting or cascading.
    const ownedIdsSubquery = tx
      .select({ id: agentSessionTable.id })
      .from(agentSessionTable)
      .where(inArray(agentSessionTable.ownerSessionId, chunk));
    await tx
      .update(agentSessionMessageTable)
      .set({ parentId: null })
      .where(inArray(agentSessionMessageTable.sessionId, ownedIdsSubquery));
    await tx
      .update(agentSessionMessageTable)
      .set({ parentId: null })
      .where(inArray(agentSessionMessageTable.sessionId, chunk));
    await tx.delete(agentSessionTable).where(inArray(agentSessionTable.id, chunk));
  }
}

/** Projects recoverable files, folders, sessions, and agents into one cursor stream. */
export class TrashService {
  constructor(private readonly dbService: DbService) {}

  async list(params: unknown = {}, signal?: AbortSignal) {
    const query = TrashQuerySchema.parse(params);
    const cursor = decodeListCursor(query.cursor, asNumericKey, 'trash');
    const ordering = keysetOrdering(sql`deleted_at`, sql`kind || ':' || id`, {
      major: 'desc',
      tie: 'desc',
    });
    const conditions = [
      filterCondition(query.filter),
      cursor ? ordering.where(cursor) : undefined,
    ].filter((part): part is NonNullable<typeof part> => part !== undefined);
    const whereClause = conditions.length ? sql.join(conditions, sql` AND `) : sql`1 = 1`;
    const rows = await this.dbService.withRead(
      (sqlite) =>
        readSqliteRows<TrashSqlRow>(
          sqlite,
          sql`
      SELECT ${trashSelect} FROM ${trashRows}
      WHERE ${whereClause} ORDER BY ${sql.join(ordering.orderBy, sql`, `)} LIMIT ${query.limit + 1}
    `,
          signal,
        ),
      signal,
    );
    const items = rows.slice(0, query.limit).map(toTrashItem);
    const tail = items.at(-1);
    return {
      items,
      ...(rows.length > query.limit && tail
        ? { nextCursor: encodeCursor(tail.deletedAt, `${tail.kind}:${tail.id}`) }
        : {}),
    };
  }

  async summary(): Promise<TrashSummary> {
    const [row] = await this.dbService.withRead((sqlite) =>
      readSqliteRows<TrashSummary>(
        sqlite,
        sql`
      SELECT
        count(*) AS total,
        coalesce(sum(CASE WHEN kind IN ('file', 'folder') THEN 1 ELSE 0 END), 0) AS files,
        coalesce(sum(CASE WHEN kind IN ('file', 'folder') THEN size ELSE 0 END), 0) AS "fileBytes",
        coalesce(sum(CASE WHEN kind = 'session' THEN 1 ELSE 0 END), 0) AS sessions,
        coalesce(sum(CASE WHEN kind = 'agent' THEN 1 ELSE 0 END), 0) AS agents
      FROM ${trashRows}
    `,
      ),
    );
    return {
      total: Number(row?.total ?? 0),
      files: Number(row?.files ?? 0),
      fileBytes: Number(row?.fileBytes ?? 0),
      sessions: Number(row?.sessions ?? 0),
      agents: Number(row?.agents ?? 0),
    };
  }

  async get(kind: TrashKind, id: string): Promise<TrashItem> {
    const [row] = await this.dbService.withRead((sqlite) =>
      readSqliteRows<TrashSqlRow>(
        sqlite,
        sql`
      SELECT ${trashSelect} FROM ${trashRows} WHERE kind = ${kind} AND id = ${id}
    `,
      ),
    );
    if (!row) throw DataApiErrorFactory.notFound('TrashItem', id);
    return toTrashItem(row);
  }

  /** Snapshot the exact deletion time so a concurrent restore/re-delete cannot be purged. */
  async candidates(before?: number, limit?: number) {
    const condition = before === undefined ? undefined : sql`deleted_at < ${before}`;
    const ordering =
      limit === undefined ? sql`` : sql` ORDER BY deleted_at ASC, kind ASC, id ASC LIMIT ${limit}`;
    const rows = await this.dbService.withRead((sqlite) =>
      readSqliteRows<TrashSqlRow>(
        sqlite,
        sql`
      SELECT ${trashSelect} FROM ${trashRows} WHERE ${condition ?? sql`1 = 1`}${ordering}
    `,
      ),
    );
    return rows.map(toTrashItem);
  }

  async restoreSession(
    id: string,
    signal?: AbortSignal,
    expected?: { deletedAt: number; restoreOwner: boolean },
  ): Promise<void> {
    signal?.throwIfAborted();
    const { restoredAgentId } = await this.dbService.withWriteTx(async (tx) => {
      signal?.throwIfAborted();
      const [session] = await tx
        .select()
        .from(agentSessionTable)
        .where(eq(agentSessionTable.id, id))
        .limit(1);
      if (
        !session ||
        session.deletedAt === null ||
        session.trashedWith !== null ||
        session.ownerSessionId !== null
      ) {
        throw DataApiErrorFactory.notFound('TrashItem', id);
      }

      let agentIdToNotify: string | null = null;
      const [owner] = await tx
        .select({
          id: agentTable.id,
          deletedAt: agentTable.deletedAt,
          purgedAt: agentTable.purgedAt,
        })
        .from(agentTable)
        .where(eq(agentTable.id, session.agentId))
        .limit(1);
      if (
        expected &&
        (session.deletedAt !== expected.deletedAt ||
          !owner ||
          owner.purgedAt !== null ||
          (owner.deletedAt !== null) !== expected.restoreOwner)
      ) {
        throw DataApiErrorFactory.conflict('The deleted session or its owner changed.');
      }
      // If the owning Agent is also in trash, restore it so the restored Session is runnable again,
      // and detach its other grouped sessions into independent trash entries so none are lost.
      if (owner && owner.deletedAt !== null && owner.purgedAt === null) {
        await tx
          .update(agentTable)
          .set({
            deletedAt: null,
            updatedAt: monotonicUpdateTimestamp(agentTable.updatedAt),
          })
          .where(eq(agentTable.id, owner.id));
        await tx
          .update(agentSessionTable)
          .set({
            trashedWith: null,
            updatedAt: monotonicUpdateTimestamp(agentSessionTable.updatedAt),
          })
          .where(eq(agentSessionTable.trashedWith, owner.id));
        agentIdToNotify = owner.id;
      }

      let clearForkLineage = false;
      if (session.forkedFromSessionId) {
        const [parent] = await tx
          .select({ id: agentSessionTable.id, deletedAt: agentSessionTable.deletedAt })
          .from(agentSessionTable)
          .where(eq(agentSessionTable.id, session.forkedFromSessionId))
          .limit(1);
        clearForkLineage = !parent || parent.deletedAt !== null;
      }

      await tx
        .update(agentSessionTable)
        .set({
          deletedAt: null,
          trashedWith: null,
          ...(clearForkLineage ? { forkedFromSessionId: null, forkBoundaryMessageId: null } : {}),
          updatedAt: monotonicUpdateTimestamp(agentSessionTable.updatedAt),
        })
        .where(eq(agentSessionTable.id, id));
      await tx
        .update(agentSessionTable)
        .set({
          deletedAt: null,
          trashedWith: null,
          updatedAt: monotonicUpdateTimestamp(agentSessionTable.updatedAt),
        })
        .where(eq(agentSessionTable.ownerSessionId, id));

      return { restoredAgentId: agentIdToNotify };
    });

    publishDataApiChanges([
      '/agent-sessions',
      `/agent-sessions/${id}`,
      ...(restoredAgentId ? ['/agents', `/agents/${restoredAgentId}`] : []),
      '/trash',
      '/trash/summary',
    ]);
  }

  async restoreAgent(id: string, signal?: AbortSignal): Promise<void> {
    signal?.throwIfAborted();
    const restoredSessionIds = await this.dbService.withWriteTx(async (tx) => {
      signal?.throwIfAborted();
      const [agent] = await tx
        .select({
          id: agentTable.id,
          deletedAt: agentTable.deletedAt,
          purgedAt: agentTable.purgedAt,
        })
        .from(agentTable)
        .where(eq(agentTable.id, id))
        .limit(1);
      if (!agent || agent.deletedAt === null || agent.purgedAt !== null) {
        throw DataApiErrorFactory.notFound('TrashItem', id);
      }

      await tx
        .update(agentTable)
        .set({
          deletedAt: null,
          updatedAt: monotonicUpdateTimestamp(agentTable.updatedAt),
        })
        .where(eq(agentTable.id, id));

      const grouped = await tx
        .select({
          id: agentSessionTable.id,
          forkedFromSessionId: agentSessionTable.forkedFromSessionId,
        })
        .from(agentSessionTable)
        .where(
          and(eq(agentSessionTable.trashedWith, id), isNull(agentSessionTable.ownerSessionId)),
        );
      if (!grouped.length) return [];

      const groupedIds = new Set(grouped.map((row) => row.id));
      const externalParentIds = [
        ...new Set(
          grouped.flatMap((row) =>
            row.forkedFromSessionId && !groupedIds.has(row.forkedFromSessionId)
              ? [row.forkedFromSessionId]
              : [],
          ),
        ),
      ];
      const activeExternalParents = new Set(
        externalParentIds.length
          ? (
              await tx
                .select({ id: agentSessionTable.id })
                .from(agentSessionTable)
                .where(
                  and(
                    inArray(agentSessionTable.id, externalParentIds),
                    isNull(agentSessionTable.deletedAt),
                  ),
                )
            ).map((row) => row.id)
          : [],
      );
      const detachedIds = grouped
        .filter(
          (row) =>
            row.forkedFromSessionId !== null &&
            !groupedIds.has(row.forkedFromSessionId) &&
            !activeExternalParents.has(row.forkedFromSessionId),
        )
        .map((row) => row.id);
      if (detachedIds.length) {
        await tx
          .update(agentSessionTable)
          .set({
            forkedFromSessionId: null,
            forkBoundaryMessageId: null,
            updatedAt: monotonicUpdateTimestamp(agentSessionTable.updatedAt),
          })
          .where(inArray(agentSessionTable.id, detachedIds));
      }

      await tx
        .update(agentSessionTable)
        .set({
          deletedAt: null,
          trashedWith: null,
          updatedAt: monotonicUpdateTimestamp(agentSessionTable.updatedAt),
        })
        .where(eq(agentSessionTable.trashedWith, id));

      return grouped.map((row) => row.id);
    });

    publishDataApiChanges([
      '/agents',
      `/agents/${id}`,
      ...(restoredSessionIds.length
        ? [
            '/agent-sessions',
            ...restoredSessionIds.map((sessionId) => `/agent-sessions/${sessionId}`),
          ]
        : []),
      '/trash',
      '/trash/summary',
    ]);
  }

  /** Permanently remove a trashed Session if its deletion snapshot still matches. */
  async purgeSession(
    item: Pick<TrashItem, 'id' | 'deletedAt'>,
  ): Promise<{ purged: boolean; removedAvatar: string | null; removedAvatarAgentId?: string }> {
    const outcome = await this.dbService.withWriteTx(async (tx) => {
      const [session] = await tx
        .select({ id: agentSessionTable.id, agentId: agentSessionTable.agentId })
        .from(agentSessionTable)
        .where(
          and(
            eq(agentSessionTable.id, item.id),
            eq(agentSessionTable.deletedAt, item.deletedAt),
            isNull(agentSessionTable.trashedWith),
            isNull(agentSessionTable.ownerSessionId),
          ),
        )
        .limit(1);
      if (!session) return { purged: false, removedAvatar: null };

      await hardDeleteSessionsTx(tx, [session.id]);

      // Garbage-collect a retired tombstone Agent once its last historical Session is gone.
      const [owner] = await tx
        .select({
          id: agentTable.id,
          avatar: agentTable.avatar,
          managedRemoteId: agentTable.managedRemoteId,
          purgedAt: agentTable.purgedAt,
        })
        .from(agentTable)
        .where(eq(agentTable.id, session.agentId))
        .limit(1);
      let removedAvatar: string | null = null;
      let removedAvatarAgentId: string | undefined;
      if (owner && owner.purgedAt !== null) {
        const [remaining] = await tx
          .select({ id: agentSessionTable.id })
          .from(agentSessionTable)
          .where(eq(agentSessionTable.agentId, owner.id))
          .limit(1);
        if (!remaining) {
          if (owner.managedRemoteId === null) await recordPurgedLocalAgentStateTx(tx, owner.id);
          await tx.delete(agentTable).where(eq(agentTable.id, owner.id));
          removedAvatar = owner.avatar;
          removedAvatarAgentId = owner.id;
        }
      }

      return { purged: true, removedAvatar, removedAvatarAgentId };
    });

    if (outcome.purged) publishDataApiChanges(['/trash', '/trash/summary']);
    return outcome;
  }

  /** Permanently remove a trashed Agent and its trashed Sessions if its deletion snapshot matches. */
  async purgeAgent(
    item: Pick<TrashItem, 'id' | 'deletedAt'>,
  ): Promise<{ purged: boolean; removedAvatar: string | null; removedAvatarAgentId?: string }> {
    const outcome = await this.dbService.withWriteTx(async (tx) => {
      const [agent] = await tx
        .select({
          id: agentTable.id,
          avatar: agentTable.avatar,
          managedRemoteId: agentTable.managedRemoteId,
        })
        .from(agentTable)
        .where(
          and(
            eq(agentTable.id, item.id),
            eq(agentTable.deletedAt, item.deletedAt),
            isNull(agentTable.purgedAt),
          ),
        )
        .limit(1);
      if (!agent) return { purged: false, removedAvatar: null };

      const groupedSessions = await tx
        .select({ id: agentSessionTable.id })
        .from(agentSessionTable)
        .where(
          and(
            eq(agentSessionTable.agentId, agent.id),
            eq(agentSessionTable.trashedWith, agent.id),
            eq(agentSessionTable.deletedAt, item.deletedAt),
            isNull(agentSessionTable.ownerSessionId),
          ),
        );
      await hardDeleteSessionsTx(
        tx,
        groupedSessions.map((session) => session.id),
      );

      // Retain a hidden tombstone while any other Session (e.g. an independently trashed
      // Session with its own retention window, or a historical active Session) still references
      // this Agent; purgeSession() removes the tombstone and avatar once the last one is gone.
      const [remainingSession] = await tx
        .select({ id: agentSessionTable.id })
        .from(agentSessionTable)
        .where(eq(agentSessionTable.agentId, agent.id))
        .limit(1);
      if (remainingSession) {
        await tx
          .update(agentTable)
          .set({
            purgedAt: Date.now(),
            updatedAt: monotonicUpdateTimestamp(agentTable.updatedAt),
          })
          .where(eq(agentTable.id, agent.id));
        return { purged: true, removedAvatar: null };
      }

      if (agent.managedRemoteId === null) await recordPurgedLocalAgentStateTx(tx, agent.id);
      await tx.delete(agentTable).where(eq(agentTable.id, agent.id));
      return { purged: true, removedAvatar: agent.avatar, removedAvatarAgentId: agent.id };
    });

    if (outcome.purged) publishDataApiChanges(['/trash', '/trash/summary']);
    return outcome;
  }
}
