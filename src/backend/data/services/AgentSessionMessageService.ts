import {
  and,
  asc,
  desc,
  eq,
  inArray,
  isNull,
  notExists,
  notInArray,
  or,
  type SQL,
  sql,
} from 'drizzle-orm';
import { alias } from 'drizzle-orm/sqlite-core';

import { application } from '@/backend/core/application/Application';
import { publishDataApiChanges } from '@/backend/data/dataApiChanges';
import {
  agentSessionMessageResourceCandidate,
  agentSessionMessageResourceIndex,
  agentSessionMessageTable,
  agentSessionTable,
  agentTable,
} from '@/backend/data/db/schemas';
import {
  type AgentMessageSibling,
  type AgentMessageView,
  AgentToolResultSchema,
} from '@/shared/contracts/agent';
import { DataApiErrorFactory } from '@/shared/data/api/errors';
import {
  AGENT_SESSION_MESSAGES_DEFAULT_LIMIT,
  AgentTranscriptSelectionSchema,
  type AgentTranscriptSelection,
  type AgentSessionMessagePage,
  type AgentSessionResources,
  type AgentSessionTurns,
  type ListAgentSessionMessagesQueryParams,
  ListAgentSessionMessagesQuerySchema,
  SaveAgentMessageTranslationSchema,
  type SaveAgentMessageTranslation,
} from '@/shared/data/api/schemas/agentSessionMessages';
import {
  readMessageTranslations,
  type MessageTranslations,
} from '@/shared/data/types/messageTranslation';
import { projectAgentMessageDisplay } from '@/shared/utils/agentMessageDisplay';
import {
  CONVERSATION_TURN_PREVIEW_LENGTH,
  formatConversationTurnPreview,
} from '@/shared/utils/conversationTurnPreview';
import {
  buildDesktopTaskPipViewModel,
  desktopTaskPipTargetKey,
} from '@/shared/utils/desktopTaskPipModel';
import { messageTranslationText } from '@/shared/utils/messageTranslation';
import { sha256HexOfText } from '@/shared/utils/sha256';

import {
  activeNodeIdSql,
  messagePathIdsSql,
  messagePathRowsSql,
  messageTreeOrder,
} from './utils/agentMessageTree';
import {
  agentMessageViewColumns,
  type AgentMessageViewRow,
  toAgentSessionView,
  toReadableAgentMessageViews,
} from './utils/agentSessionRows';
import { asNumericKey, decodeListCursor, encodeCursor } from './utils/keysetCursor';

/** Durable transcript reads and message-owned reading aids. */
export class AgentSessionMessageService {
  private get db() {
    return application.get('DbService').getDb();
  }

  /** Merge one completed language without replacing message parts or other languages. */
  async saveTranslation(
    sessionId: string,
    messageId: string,
    input: SaveAgentMessageTranslation,
  ): Promise<MessageTranslations> {
    SaveAgentMessageTranslationSchema.parse(input);
    const translations = await application.get('DbService').withWriteTx(async (tx) => {
      const [message] = await tx
        .select({
          data: agentSessionMessageTable.data,
          role: agentSessionMessageTable.role,
          status: agentSessionMessageTable.status,
        })
        .from(agentSessionMessageTable)
        .where(
          and(
            eq(agentSessionMessageTable.id, messageId),
            eq(agentSessionMessageTable.sessionId, sessionId),
          ),
        )
        .limit(1);
      if (!message) throw DataApiErrorFactory.notFound('AgentSessionMessage', messageId);
      const text = messageTranslationText(message.data.parts);
      if (
        message.role !== 'assistant' ||
        message.status !== 'success' ||
        !text ||
        sha256HexOfText(text) !== input.sourceHash
      )
        throw DataApiErrorFactory.conflict(
          'The translation source has changed',
          'AgentSessionMessage',
        );
      const previous = readMessageTranslations(message.data.translations);
      const translations: MessageTranslations = {
        sourceHash: input.sourceHash,
        results: {
          ...(previous?.sourceHash === input.sourceHash ? previous.results : {}),
          [input.language]: { content: input.content, createdAt: Date.now() },
        },
      };
      await tx
        .update(agentSessionMessageTable)
        .set({ data: { ...message.data, translations } })
        .where(eq(agentSessionMessageTable.id, messageId));
      return translations;
    });
    publishDataApiChanges([`/agent-sessions/${sessionId}/messages`]);
    return translations;
  }

  async listByCursor(
    sessionId: string,
    params: ListAgentSessionMessagesQueryParams = {},
  ): Promise<AgentSessionMessagePage> {
    const query = ListAgentSessionMessagesQuerySchema.parse(params);
    const [session] = await this.db
      .select({ id: agentSessionTable.id })
      .from(agentSessionTable)
      .where(eq(agentSessionTable.id, sessionId))
      .limit(1);
    if (!session) {
      throw DataApiErrorFactory.notFound('AgentSession', sessionId);
    }

    if (query.ids) {
      const rows = await this.db
        .select(agentMessageViewColumns)
        .from(agentSessionMessageTable)
        .where(
          and(
            eq(agentSessionMessageTable.sessionId, sessionId),
            inArray(agentSessionMessageTable.id, query.ids),
          ),
        )
        .orderBy(desc(agentSessionMessageTable.createdAt), desc(agentSessionMessageTable.id));
      return { items: await this.withSiblings(sessionId, toReadableAgentMessageViews(rows)) };
    }

    const limit = query.limit ?? AGENT_SESSION_MESSAGES_DEFAULT_LIMIT;
    if (query.aroundMessageId) {
      return this.readAround(
        sessionId,
        query.aroundMessageId,
        limit,
        query.settledOnly,
        query.aroundMode,
      );
    }

    const cursor = decodeListCursor(query.cursor, asNumericKey, 'agent-session-messages');
    const isNewer = query.direction === 'newer';
    if (isNewer && !cursor) {
      throw DataApiErrorFactory.validation({ cursor: ['Invalid message cursor'] });
    }
    const rows = await this.readRows(
      sessionId,
      limit + 1,
      isNewer ? 'asc' : 'desc',
      cursor,
      query.settledOnly,
    );
    const selectedRows = rows.slice(0, limit);
    const pageRows = isNewer ? selectedRows.toReversed() : selectedRows;
    const head = pageRows[0];
    const tail = pageRows.at(-1);
    return {
      items: await this.withSiblings(sessionId, toReadableAgentMessageViews(pageRows)),
      ...(tail && (isNewer ? cursor : rows.length > limit)
        ? { nextCursor: encodeCursor(tail.createdAt, tail.id) }
        : {}),
      ...(head && (isNewer ? rows.length > limit : cursor)
        ? { previousCursor: encodeCursor(head.createdAt, head.id) }
        : {}),
    };
  }

  /** One SELECT holds SQLite's read snapshot for both selection and session metadata. */
  async readSelection(sessionId: string, ids: string[]): Promise<AgentTranscriptSelection> {
    const input = AgentTranscriptSelectionSchema.parse({ ids });
    const rows = await this.readTranscriptRows(
      sessionId,
      inArray(agentSessionMessageTable.id, input.ids),
    );
    if (!rows[0]) throw DataApiErrorFactory.notFound('AgentSession', sessionId);
    const messages = rows.flatMap(({ message }) => (message ? [message] : []));
    if (messages.length !== new Set(input.ids).size)
      throw DataApiErrorFactory.notFound('AgentSessionMessage', sessionId);
    if (messages.some((message) => message.role === 'system'))
      throw DataApiErrorFactory.notFound('AgentSessionMessage', sessionId);
    if (messages.some((message) => message.status === 'pending' || message.status === 'streaming'))
      throw DataApiErrorFactory.validation({ ids: ['Only settled messages can be exported'] });
    return {
      assistantName: rows[0].assistantName ?? undefined,
      session: toAgentSessionView(rows[0].session),
      messages: toReadableAgentMessageViews(messages),
    };
  }

  /** The selected path and its metadata come from one read, without the sharing selection limit. */
  async readTranscript(sessionId: string): Promise<AgentTranscriptSelection> {
    const rows = await this.readTranscriptRows(sessionId, this.onSelectedPath(sessionId));
    if (!rows[0]) throw DataApiErrorFactory.notFound('AgentSession', sessionId);
    return {
      assistantName: rows[0].assistantName ?? undefined,
      session: toAgentSessionView(rows[0].session),
      messages: toReadableAgentMessageViews(
        rows.flatMap(({ message }) => (message && message.role !== 'system' ? [message] : [])),
      ),
    };
  }

  /** Read the selected path and all its resources in one SQLite snapshot. */
  async readResources(sessionId: string): Promise<AgentSessionResources> {
    const selectedLeafWithCandidates = sql`CASE
      WHEN EXISTS (SELECT 1 FROM resource_candidates) THEN ${activeNodeIdSql(sessionId)}
    END`;
    const rows = await this.db.values<
      [
        messageId: string | null,
        toolCallId: string | null,
        inputJson: string | null,
        outputJson: string | null,
        fileEntryId: string | null,
      ]
    >(sql`
      WITH resource_candidates AS MATERIALIZED (
        SELECT id FROM agent_session_message INDEXED BY ${sql.identifier(agentSessionMessageResourceIndex)}
        WHERE session_id = ${sessionId} AND ${agentSessionMessageResourceCandidate}
      ), assistant_parts AS (
        SELECT message.id AS message_id, path.distance, CAST(part.key AS INTEGER) AS part_index,
          CASE WHEN part.type = 'object' THEN part.value ELSE '{}' END AS body
        FROM (${messagePathRowsSql(sessionId, selectedLeafWithCandidates)}) AS path
        JOIN resource_candidates AS candidate ON candidate.id = path.id
        JOIN agent_session_message AS message ON message.id = candidate.id
        CROSS JOIN json_each(CASE WHEN json_valid(message.data) THEN message.data ELSE '{}' END, '$.parts') AS part
      )
      SELECT resource.message_id, resource.tool_call_id, resource.input, resource.output, resource.file_entry_id
      FROM agent_session AS session
      LEFT JOIN (
        SELECT message_id, distance, part_index, json_extract(body, '$.toolCallId') AS tool_call_id,
          body -> '$.input' AS input, body -> '$.output' AS output, NULL AS file_entry_id
        FROM assistant_parts
        WHERE json_extract(body, '$.type') IN ('dynamic-tool', 'tool-desktop_dispatch_task')
          AND json_extract(body, '$.toolRef.source') = 'builtin'
          AND json_extract(body, '$.toolRef.capabilityId') = 'desktop_dispatch_task'
          AND json_extract(body, '$.state') = 'output-available'
          AND json_type(body, '$.toolCallId') = 'text'
        UNION ALL
        SELECT message_id, distance, part_index, NULL, NULL, NULL, file_entry.id
        FROM assistant_parts
        JOIN file_entry ON file_entry.id = json_extract(body, '$.fileEntryId')
          AND file_entry.deleted_at IS NULL
        WHERE json_extract(body, '$.type') = 'file'
          AND json_type(body, '$.fileEntryId') = 'text'
          AND (json_extract(body, '$.purpose') IS NULL OR json_extract(body, '$.purpose') = 'artifact')
      ) AS resource ON 1 = 1
      WHERE session.id = ${sessionId}
      ORDER BY resource.distance ASC, resource.part_index DESC, resource.message_id DESC
    `);
    if (!rows.length) throw DataApiErrorFactory.notFound('AgentSession', sessionId);

    const dispatches: AgentSessionResources['dispatches'] = [];
    const fileIds = new Set<string>();
    const dispatchKeys = new Set<string>();
    for (const [messageId, toolCallId, inputJson, outputJson, fileEntryId] of rows) {
      if (fileEntryId !== null) fileIds.add(fileEntryId);
      if (messageId === null || toolCallId === null) continue;

      const input: unknown = inputJson === null ? undefined : JSON.parse(inputJson);
      const rawOutput: unknown = outputJson === null ? undefined : JSON.parse(outputJson);
      const parsed = AgentToolResultSchema.safeParse(rawOutput);
      const output = parsed.success ? parsed.data.value : rawOutput;
      const key = desktopTaskPipTargetKey(buildDesktopTaskPipViewModel({ input, output }));
      if (!key || dispatchKeys.has(key)) continue;
      dispatchKeys.add(key);
      dispatches.push({ messageId, toolCallId, input, output });
    }
    return { dispatches, files: [...fileIds].map((fileEntryId) => ({ fileEntryId })) };
  }

  async readTurns(sessionId: string): Promise<AgentSessionTurns> {
    // The leaf and all previews come from the same database snapshot. Return only the first
    // readable text part's bounded prefix, without materializing message bodies in JavaScript.
    const rows = await this.db.values<
      [activeNodeId: string | null, id: string | null, preview: string | null]
    >(sql`
      SELECT session.active_node_id AS activeNodeId, turn.id, turn.preview
      FROM agent_session AS session
      LEFT JOIN (
        SELECT message.id, path.distance, (
          SELECT substr(ltrim(json_extract(part.value, '$.text'), ${' \t\r\n'}), 1,
            ${CONVERSATION_TURN_PREVIEW_LENGTH + 1})
          FROM json_each(CASE WHEN json_valid(message.data) THEN message.data ELSE '{}' END, '$.parts') AS part
          WHERE CASE WHEN part.type = 'object' THEN json_extract(part.value, '$.type') END = 'text'
            AND CASE WHEN part.type = 'object' THEN json_type(part.value, '$.text') END = 'text'
            AND CASE WHEN part.type = 'object' THEN trim(json_extract(part.value, '$.text'), ${' \t\r\n'}) END <> ''
          ORDER BY part.key LIMIT 1
        ) AS preview
        FROM (${messagePathRowsSql(sessionId)}) AS path
        JOIN agent_session_message AS message ON message.id = path.id AND message.role = 'user'
      ) AS turn ON 1 = 1
      WHERE session.id = ${sessionId}
      ORDER BY turn.distance
    `);
    if (!rows[0]) throw DataApiErrorFactory.notFound('AgentSession', sessionId);
    return {
      activeNodeId: rows[0][0],
      items: rows.flatMap(([, id, preview]) =>
        id ? [{ id, preview: formatConversationTurnPreview(preview ?? '') }] : [],
      ),
    };
  }

  private readTranscriptRows(sessionId: string, selection: SQL) {
    // Capture this generation before awaiting; never resolve a replacement host.
    const db = this.db;
    const order = messageTreeOrder(db, sessionId);
    return db
      .with(order)
      .select({
        session: agentSessionTable,
        message: agentMessageViewColumns,
        assistantName: agentTable.name,
      })
      .from(agentSessionTable)
      .leftJoin(agentTable, eq(agentTable.id, agentSessionTable.agentId))
      .leftJoin(
        agentSessionMessageTable,
        and(eq(agentSessionMessageTable.sessionId, agentSessionTable.id), selection),
      )
      .where(eq(agentSessionTable.id, sessionId))
      .leftJoin(order, eq(order.id, agentSessionMessageTable.id))
      .orderBy(asc(order.depth), asc(agentSessionMessageTable.id));
  }

  private async readAround(
    sessionId: string,
    messageId: string,
    limit: number,
    settledOnly = false,
    aroundMode?: 'exact',
  ) {
    const db = this.db;
    const order = messageTreeOrder(db, sessionId);
    const readTarget = (candidates: SQL) =>
      db
        .with(order)
        .select(agentMessageViewColumns)
        .from(agentSessionMessageTable)
        .innerJoin(order, eq(order.id, agentSessionMessageTable.id))
        .where(
          and(
            eq(agentSessionMessageTable.sessionId, sessionId),
            candidates,
            this.onSelectedPath(sessionId),
            this.settledTurnFilter(settledOnly),
          ),
        )
        .orderBy(desc(order.depth), desc(agentSessionMessageTable.id))
        .limit(1);
    let [target] = await readTarget(eq(agentSessionMessageTable.id, messageId));
    // Selecting another answer above it takes the message out of the transcript; read around its
    // nearest ancestor still shown, where the branches part.
    if (!target && aroundMode !== 'exact' && !(await this.isOnSelectedPath(sessionId, messageId)))
      [target] = await readTarget(
        sql`${agentSessionMessageTable.id} IN (${messagePathIdsSql(sessionId, messageId)})`,
      );
    if (!target) {
      throw DataApiErrorFactory.notFound('AgentSessionMessage', messageId);
    }

    const boundary = { key: target.createdAt, id: target.id };
    const olderCount = Math.floor((limit - 1) / 2);
    const newerCount = limit - 1 - olderCount;
    const [older, newer] = await Promise.all([
      this.readRows(sessionId, olderCount + 1, 'desc', boundary, settledOnly),
      this.readRows(sessionId, newerCount + 1, 'asc', boundary, settledOnly),
    ]);
    const rows = [
      ...newer.slice(0, newerCount).toReversed(),
      target,
      ...older.slice(0, olderCount),
    ];
    const head = rows[0];
    const tail = rows[rows.length - 1];
    return {
      items: await this.withSiblings(sessionId, toReadableAgentMessageViews(rows)),
      ...(older.length > olderCount ? { nextCursor: encodeCursor(tail.createdAt, tail.id) } : {}),
      ...(newer.length > newerCount
        ? { previousCursor: encodeCursor(head.createdAt, head.id) }
        : {}),
    };
  }

  private async readRows(
    sessionId: string,
    limit: number,
    direction: 'asc' | 'desc',
    cursor: { key: number; id: string } | null,
    settledOnly = false,
  ): Promise<AgentMessageViewRow[]> {
    if (direction === 'desc') {
      const older = await this.readOlderRows(sessionId, limit, cursor?.id ?? null, settledOnly);
      if (older) return older;
      // An older cursor from a previous branch still resolves by its depth.
    }
    // Cursor IDs anchor tree position; reservation timestamps do not encode execution order.
    const db = this.db;
    const order = messageTreeOrder(db, sessionId);
    const cursorDepth = cursor
      ? sql`(SELECT message_order_depth FROM message_order WHERE message_order_id = ${cursor.id})`
      : undefined;
    const sort = direction === 'asc' ? asc : desc;
    return db
      .with(order)
      .select(agentMessageViewColumns)
      .from(agentSessionMessageTable)
      .innerJoin(order, eq(order.id, agentSessionMessageTable.id))
      .where(
        and(
          eq(agentSessionMessageTable.sessionId, sessionId),
          this.onSelectedPath(sessionId),
          cursor
            ? direction === 'asc'
              ? sql`${order.depth} > ${cursorDepth}`
              : sql`${order.depth} < ${cursorDepth}`
            : undefined,
          this.settledTurnFilter(settledOnly),
        ),
      )
      .orderBy(sort(order.depth), sort(agentSessionMessageTable.id))
      .limit(limit);
  }

  private async readOlderRows(
    sessionId: string,
    limit: number,
    cursorId: string | null,
    settledOnly: boolean,
  ): Promise<AgentMessageViewRow[] | null> {
    const db = this.db;
    const message = agentSessionMessageTable;
    const eligible =
      and(eq(message.sessionId, sessionId), this.settledTurnFilter(settledOnly)) ??
      eq(message.sessionId, sessionId);
    // included_before is NULL until the cursor is reached; keep the cursor row as an
    // included = 0 marker so an on-branch empty boundary does not fall back to depth order.
    const page = db.$with('older_page').as(
      db.select({
        id: sql<string>`path.id`.as('page_id'),
        distance: sql<number>`path.distance`.as('distance'),
        included: sql<number>`path.included`.as('included'),
      }).from(sql`(
          WITH RECURSIVE path(id, parent_id, distance, included_before, included) AS (
            SELECT ${message.id}, ${message.parentId}, 0,
              CASE WHEN ${cursorId} IS NULL OR ${message.id} = ${cursorId} THEN 0 END,
              CASE WHEN ${cursorId} IS NULL AND ${eligible} THEN 1 ELSE 0 END
            FROM ${message}
            WHERE ${message.id} = ${activeNodeIdSql(sessionId)} AND ${message.sessionId} = ${sessionId}
            UNION ALL
            SELECT ${message.id}, ${message.parentId}, path.distance + 1,
              CASE
                WHEN path.included_before IS NOT NULL THEN path.included_before + path.included
                WHEN ${message.id} = ${cursorId} AND ${message.sessionId} = ${sessionId} THEN 0
              END,
              CASE WHEN path.included_before IS NOT NULL AND ${eligible} THEN 1 ELSE 0 END
            FROM path JOIN ${message} ON ${message.id} = path.parent_id
            WHERE path.included_before IS NULL OR path.included_before + path.included < ${limit}
          )
          SELECT id, distance, included FROM path
          WHERE included = 1 OR (id = ${cursorId} AND included_before = 0)
        ) AS path`),
    );
    const rows = await db
      .with(page)
      .select({
        included: page.included,
        message: agentMessageViewColumns,
      })
      .from(page)
      .leftJoin(message, and(eq(page.included, 1), eq(message.id, page.id)))
      .orderBy(asc(page.distance));
    if (cursorId && !rows.length) return null;
    return rows.flatMap((row) => (row.included === 1 && row.message ? [row.message] : []));
  }

  private async isOnSelectedPath(sessionId: string, messageId: string): Promise<boolean> {
    const [row] = await this.db
      .select({ id: agentSessionMessageTable.id })
      .from(agentSessionMessageTable)
      .where(
        and(
          eq(agentSessionMessageTable.id, messageId),
          eq(agentSessionMessageTable.sessionId, sessionId),
          this.onSelectedPath(sessionId),
        ),
      )
      .limit(1);
    return Boolean(row);
  }

  /** The transcript is the selected leaf's ancestor chain (docs/references/agent/agent-persistence.md). */
  private onSelectedPath(sessionId: string) {
    return sql`${agentSessionMessageTable.id} IN (${messagePathIdsSql(sessionId)})`;
  }

  /** Attach every alternative at each branch point the page passes through. */
  private async withSiblings(
    sessionId: string,
    items: AgentMessageView[],
  ): Promise<AgentMessageView[]> {
    if (!items.length) return items;
    const parents = [...new Set(items.flatMap((item) => (item.parentId ? [item.parentId] : [])))];
    const rows = await this.db
      .select({
        id: agentSessionMessageTable.id,
        parentId: agentSessionMessageTable.parentId,
        modelId: agentSessionMessageTable.modelId,
        status: agentSessionMessageTable.status,
        siblingsGroupId: agentSessionMessageTable.siblingsGroupId,
      })
      .from(agentSessionMessageTable)
      // Parent ids already belong to this Session; a Session filter beside them lets SQLite pick
      // the Session index and scan the whole transcript instead of the parent index.
      .where(
        or(
          parents.length ? inArray(agentSessionMessageTable.parentId, parents) : undefined,
          items.some((item) => item.parentId === null)
            ? and(
                isNull(agentSessionMessageTable.parentId),
                eq(agentSessionMessageTable.sessionId, sessionId),
              )
            : undefined,
        ),
      )
      .orderBy(asc(agentSessionMessageTable.createdAt), asc(agentSessionMessageTable.id));
    const children = new Map<string | null, AgentMessageSibling[]>();
    for (const { parentId, ...sibling } of rows) {
      const list = children.get(parentId) ?? [];
      list.push(sibling as AgentMessageSibling);
      children.set(parentId, list);
    }
    return items.map((item) => {
      const siblings = item.parentId === undefined ? undefined : children.get(item.parentId);
      return projectAgentMessageDisplay(
        siblings && siblings.length > 1 ? { ...item, siblings } : item,
      );
    });
  }

  private settledTurnFilter(settledOnly: boolean) {
    if (!settledOnly) return undefined;
    const unsettled = alias(agentSessionMessageTable, 'unsettled_turn');
    return and(
      notInArray(agentSessionMessageTable.status, ['pending', 'streaming']),
      notExists(
        this.db
          .select({ id: unsettled.id })
          .from(unsettled)
          .where(
            and(
              eq(unsettled.sessionId, agentSessionMessageTable.sessionId),
              eq(unsettled.turnId, agentSessionMessageTable.turnId),
              eq(unsettled.role, 'assistant'),
              inArray(unsettled.status, ['pending', 'streaming']),
            ),
          ),
      ),
    );
  }
}

export const agentSessionMessageService = new AgentSessionMessageService();
