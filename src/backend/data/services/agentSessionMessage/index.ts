import { and, eq, isNull, type SQL, sql } from 'drizzle-orm';
import type { SQLiteDatabase } from 'expo-sqlite';

import { application } from '@/backend/core/application';
import { publishDataApiChanges } from '@/backend/data/dataApiChanges';
import type { Database } from '@/backend/data/db/DbService';
import { readSqliteRows } from '@/backend/data/db/readSqliteRows';
import {
  agentSessionMessagePartTable,
  agentSessionMessageTable,
  agentSessionTable,
} from '@/backend/data/db/schemas';
import {
  type AgentMessageSibling,
  type AgentMessageView,
  AgentMessagePartSchema,
  AgentToolResultSchema,
  AgentToolOutputDetailSchema,
  type AgentToolOutputDetail,
  type AgentReadToolOutputInput,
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
  messageTreeDepthsSql,
} from '../utils/agentMessageTree';
import {
  attachAgentSessionMessagePartsAsync,
  FULL_MESSAGE_PARTS,
  hasNonBlankPartText,
  readAgentSessionToolOutputAsync,
  validMessagePartPayload,
} from '../utils/agentSessionMessageParts';
import {
  agentMessageViewSqlColumns,
  type StoredAgentMessageViewRow,
  type AgentMessageViewSqlRow,
  type AgentSessionViewRow,
  fromAgentMessageViewSqlRow,
  toAgentSessionView,
  toReadableAgentMessageViews,
} from '../utils/agentSessionRows';
import { asNumericKey, decodeListCursor, encodeCursor } from '../utils/keysetCursor';

type NullableColumns<TRow> = { [K in keyof TRow]: TRow[K] | null };
type OlderPageSqlRow = { included: number } & NullableColumns<AgentMessageViewSqlRow>;
type TranscriptSqlRow = {
  rowSessionId: string;
  rowAgentId: string;
  rowModel: string | null;
  rowName: string;
  rowWorkspaceFolderId: string | null;
  rowIsNameManuallyEdited: number | boolean;
  rowRuntimeRevision: number;
  rowLastActivityAt: number;
  rowCreatedAt: number;
  rowUpdatedAt: number;
  rowForkedFromSessionId: string | null;
  rowForkBoundaryMessageId: string | null;
  rowActiveNodeId: string | null;
  assistantName: string | null;
  assistantAvatar: string | null;
} & NullableColumns<AgentMessageViewSqlRow>;

function sqlList(values: readonly string[]): SQL {
  return sql.join(
    values.map((value) => sql`${value}`),
    sql`, `,
  );
}

function toSessionRow(row: TranscriptSqlRow): AgentSessionViewRow {
  return {
    id: row.rowSessionId,
    agentId: row.rowAgentId,
    model: row.rowModel,
    name: row.rowName,
    workspaceFolderId: row.rowWorkspaceFolderId,
    isNameManuallyEdited: Boolean(row.rowIsNameManuallyEdited),
    runtimeRevision: row.rowRuntimeRevision,
    lastActivityAt: row.rowLastActivityAt,
    createdAt: row.rowCreatedAt,
    updatedAt: row.rowUpdatedAt,
    forkedFromSessionId: row.rowForkedFromSessionId,
    forkBoundaryMessageId: row.rowForkBoundaryMessageId,
    activeNodeId: row.rowActiveNodeId,
  };
}

/** Durable transcript reads and message-owned reading aids. */
export class AgentSessionMessageService {
  // Drizzle's expo-sqlite driver runs reads synchronously on the JS thread; all
  // transcript read paths execute bound SQL inside DbService.withRead() instead.
  private get dbService() {
    return application.get('DbService');
  }

  /** Local settlement writes runtime timing. Imported transcripts have no such completion. */
  async hasCompletedTextReply(tx: Database): Promise<boolean> {
    const query = sql`
        SELECT 1 FROM agent_session_message AS message
        JOIN agent_session AS session ON session.id = message.session_id
        WHERE session.owner_session_id IS NULL
          AND message.role = 'assistant' AND message.status = 'success'
          AND json_extract(CASE WHEN json_valid(message.stats) THEN message.stats END,
                           '$.runtimeTiming.completedAt') IS NOT NULL
          AND EXISTS (
            SELECT 1 FROM agent_session_message_part AS part
            WHERE part.message_id = message.id AND part.session_id = message.session_id
              AND part.type = 'text' AND json_type(${validMessagePartPayload}, '$.text') = 'text'
              AND ${hasNonBlankPartText}
          )
        LIMIT 1
      `;
    const rows = await tx.all(query);
    return rows.length > 0;
  }

  /** Merge one completed language without replacing message parts or other languages. */
  async saveTranslation(
    sessionId: string,
    messageId: string,
    input: SaveAgentMessageTranslation,
  ): Promise<MessageTranslations> {
    SaveAgentMessageTranslationSchema.parse(input);
    const translations = await this.dbService.withWriteTx(async (tx) => {
      const [message] = await tx
        .select({
          data: agentSessionMessageTable.data,
          role: agentSessionMessageTable.role,
          status: agentSessionMessageTable.status,
        })
        .from(agentSessionMessageTable)
        .innerJoin(agentSessionTable, eq(agentSessionMessageTable.sessionId, agentSessionTable.id))
        .where(
          and(
            isNull(agentSessionTable.deletedAt),
            eq(agentSessionMessageTable.id, messageId),
            eq(agentSessionMessageTable.sessionId, sessionId),
          ),
        )
        .limit(1);
      if (!message) throw DataApiErrorFactory.notFound('AgentSessionMessage', messageId);
      const storedParts = await tx
        .select({ payload: agentSessionMessagePartTable.payload })
        .from(agentSessionMessagePartTable)
        .where(
          and(
            eq(agentSessionMessagePartTable.sessionId, sessionId),
            eq(agentSessionMessagePartTable.messageId, messageId),
            sql`${agentSessionMessagePartTable.type} IN ('text', 'data-code') AND json_valid(${agentSessionMessagePartTable.payload})`,
          ),
        )
        .orderBy(agentSessionMessagePartTable.seq)
        .all();
      const parts = storedParts.flatMap(({ payload }) => {
        const part = AgentMessagePartSchema.safeParse(payload);
        return part.success ? [part.data] : [];
      });
      const text = messageTranslationText(parts);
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
        .set({
          data: { ...message.data, translations },
          updatedAt: sql`${agentSessionMessageTable.updatedAt}`,
        })
        .where(eq(agentSessionMessageTable.id, messageId));
      return translations;
    });
    publishDataApiChanges([`/agent-sessions/${sessionId}/messages`]);
    return translations;
  }

  async listByCursor(
    sessionId: string,
    params: ListAgentSessionMessagesQueryParams = {},
    signal?: AbortSignal,
  ): Promise<AgentSessionMessagePage> {
    const query = ListAgentSessionMessagesQuerySchema.parse(params);
    return this.dbService.withRead(async (sqlite) => {
      const [session] = await readSqliteRows<{ id: string }>(
        sqlite,
        sql`SELECT id FROM agent_session WHERE id = ${sessionId} AND deleted_at IS NULL LIMIT 1`,
        signal,
      );
      if (!session) {
        throw DataApiErrorFactory.notFound('AgentSession', sessionId);
      }

      const partOptions = {
        deferToolOutputs: query.deferToolOutputs ?? true,
        omitReasoningText: true,
      };
      if (query.ids) {
        const rows = await readSqliteRows<AgentMessageViewSqlRow>(
          sqlite,
          sql`
            SELECT ${agentMessageViewSqlColumns}
            FROM agent_session_message AS message
            WHERE message.session_id = ${sessionId}
              AND message.id IN (${sqlList(query.ids)})
            ORDER BY message.created_at DESC, message.id DESC
          `,
          signal,
        );
        return {
          items: await this.withSiblings(
            sqlite,
            sessionId,
            toReadableAgentMessageViews(
              await attachAgentSessionMessagePartsAsync(
                sqlite,
                rows.map(fromAgentMessageViewSqlRow),
                partOptions,
                signal,
              ),
            ),
            signal,
          ),
        };
      }

      const limit = query.limit ?? AGENT_SESSION_MESSAGES_DEFAULT_LIMIT;
      if (query.aroundMessageId) {
        return this.readAround(
          sqlite,
          sessionId,
          query.aroundMessageId,
          limit,
          query.settledOnly ?? false,
          query.aroundMode,
          partOptions,
          signal,
        );
      }

      const cursor = decodeListCursor(query.cursor, asNumericKey, 'agent-session-messages');
      const isNewer = query.direction === 'newer';
      if (isNewer && !cursor) {
        throw DataApiErrorFactory.validation({ cursor: ['Invalid message cursor'] });
      }
      const settledOnly = query.settledOnly ?? false;
      const older = isNewer
        ? null
        : await this.readOlderRows(
            sqlite,
            sessionId,
            limit + 1,
            cursor?.id ?? null,
            settledOnly,
            signal,
          );
      const rows =
        older ??
        (cursor
          ? await this.readCursorRows(
              sqlite,
              sessionId,
              limit + 1,
              isNewer ? 'asc' : 'desc',
              cursor,
              settledOnly,
              signal,
            )
          : []);
      const selectedRows = rows.slice(0, limit);
      const pageRows = isNewer ? selectedRows.toReversed() : selectedRows;
      const head = pageRows[0];
      const tail = pageRows.at(-1);
      return {
        items: await this.withSiblings(
          sqlite,
          sessionId,
          toReadableAgentMessageViews(
            await attachAgentSessionMessagePartsAsync(sqlite, pageRows, partOptions, signal),
          ),
          signal,
        ),
        ...(tail && (isNewer ? cursor : rows.length > limit)
          ? { nextCursor: encodeCursor(tail.createdAt, tail.id) }
          : {}),
        ...(head && (isNewer ? rows.length > limit : cursor)
          ? { previousCursor: encodeCursor(head.createdAt, head.id) }
          : {}),
      };
    }, signal);
  }

  async readToolOutput(
    lookup: AgentReadToolOutputInput,
    signal?: AbortSignal,
  ): Promise<AgentToolOutputDetail> {
    const output = await this.dbService.withRead(async (sqlite) => {
      const [session] = await readSqliteRows<{ id: string }>(
        sqlite,
        sql`SELECT id FROM agent_session WHERE id = ${lookup.sessionId} AND deleted_at IS NULL LIMIT 1`,
        signal,
      );
      if (!session) return undefined;
      return readAgentSessionToolOutputAsync(sqlite, lookup, signal);
    }, signal);
    if (output === undefined) {
      throw DataApiErrorFactory.notFound('AgentToolOutput', lookup.toolCallId);
    }
    return AgentToolOutputDetailSchema.parse({ output });
  }

  /** Read selection membership and session metadata together, then load complete parts. */
  async readSelection(
    sessionId: string,
    ids: string[],
    signal?: AbortSignal,
  ): Promise<AgentTranscriptSelection> {
    const input = AgentTranscriptSelectionSchema.parse({ ids });
    const rows = await this.dbService.withRead(
      (sqlite) =>
        this.readTranscriptRows(
          sqlite,
          sessionId,
          sql`message.id IN (${sqlList(input.ids)})`,
          signal,
        ),
      signal,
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
      assistantAvatar: rows[0].assistantAvatar ?? undefined,
      session: toAgentSessionView(rows[0].session),
      messages: toReadableAgentMessageViews(messages),
    };
  }

  /** Read the selected path without the sharing selection limit. */
  async readTranscript(sessionId: string, signal?: AbortSignal): Promise<AgentTranscriptSelection> {
    const rows = await this.dbService.withRead(
      (sqlite) => this.readTranscriptRows(sqlite, sessionId, undefined, signal),
      signal,
    );
    if (!rows[0]) throw DataApiErrorFactory.notFound('AgentSession', sessionId);
    return {
      assistantName: rows[0].assistantName ?? undefined,
      assistantAvatar: rows[0].assistantAvatar ?? undefined,
      session: toAgentSessionView(rows[0].session),
      messages: toReadableAgentMessageViews(
        rows.flatMap(({ message }) => (message && message.role !== 'system' ? [message] : [])),
      ),
    };
  }

  /** Read the selected path and all its resources in one SQLite snapshot. */
  async readResources(sessionId: string, signal?: AbortSignal): Promise<AgentSessionResources> {
    const rows = await this.dbService.withRead(
      (sqlite) =>
        readSqliteRows<{
          messageId: string | null;
          toolCallId: string | null;
          input: string | null;
          output: string | null;
          fileEntryId: string | null;
        }>(
          sqlite,
          sql`
        WITH assistant_parts AS MATERIALIZED (
          SELECT message.id AS message_id, path.distance, part.seq AS part_index,
            ${validMessagePartPayload} AS body
          FROM agent_session_message_part AS part INDEXED BY agent_session_message_part_session_type_msg_idx
          JOIN (${messagePathRowsSql(sessionId)}) AS path ON path.id = part.message_id
          JOIN agent_session_message AS message ON message.id = part.message_id
          WHERE part.session_id = ${sessionId} AND message.session_id = ${sessionId} AND message.role = 'assistant'
            AND part.type IN ('file', 'dynamic-tool', 'tool-desktop_dispatch_task')
        )
        SELECT resource.message_id AS "messageId",
          resource.tool_call_id AS "toolCallId",
          resource.input AS "input",
          resource.output AS "output",
          resource.file_entry_id AS "fileEntryId"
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
        WHERE session.id = ${sessionId} AND session.deleted_at IS NULL
        ORDER BY resource.distance ASC, resource.part_index DESC, resource.message_id DESC
      `,
          signal,
        ),
      signal,
    );
    if (!rows.length) throw DataApiErrorFactory.notFound('AgentSession', sessionId);

    const dispatches: AgentSessionResources['dispatches'] = [];
    const fileIds = new Set<string>();
    const dispatchKeys = new Set<string>();
    for (const {
      messageId,
      toolCallId,
      input: inputJson,
      output: outputJson,
      fileEntryId,
    } of rows) {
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

  async readTurns(sessionId: string, signal?: AbortSignal): Promise<AgentSessionTurns> {
    // The leaf and all previews come from the same database snapshot. Return only the first
    // readable text part's bounded prefix, without materializing message bodies in JavaScript.
    const rows = await this.dbService.withRead(
      (sqlite) =>
        readSqliteRows<{
          activeNodeId: string | null;
          id: string | null;
          preview: string | null;
        }>(
          sqlite,
          sql`
        SELECT session.active_node_id AS "activeNodeId", turn.id AS "id", turn.preview AS "preview"
        FROM agent_session AS session
        LEFT JOIN (
          SELECT message.id, path.distance, (
            SELECT substr(ltrim(json_extract(${validMessagePartPayload}, '$.text'), ${' \t\r\n'}), 1,
              ${CONVERSATION_TURN_PREVIEW_LENGTH + 1})
            FROM agent_session_message_part AS part INDEXED BY agent_session_message_part_session_type_msg_idx
            WHERE part.session_id = ${sessionId} AND part.message_id = message.id AND part.type = 'text'
              AND json_type(${validMessagePartPayload}, '$.text') = 'text'
              AND trim(json_extract(${validMessagePartPayload}, '$.text'), ${' \t\r\n'}) <> ''
            ORDER BY part.seq LIMIT 1
          ) AS preview
          FROM (${messagePathRowsSql(sessionId)}) AS path
          CROSS JOIN agent_session_message AS message ON message.id = path.id AND message.role = 'user'
        ) AS turn ON 1 = 1
        WHERE session.id = ${sessionId} AND session.deleted_at IS NULL
        ORDER BY turn.distance
      `,
          signal,
        ),
      signal,
    );
    if (!rows[0]) throw DataApiErrorFactory.notFound('AgentSession', sessionId);
    return {
      activeNodeId: rows[0].activeNodeId,
      items: rows.flatMap(({ id, preview }) =>
        id ? [{ id, preview: formatConversationTurnPreview(preview ?? '') }] : [],
      ),
    };
  }

  private async readTranscriptRows(
    sqlite: SQLiteDatabase,
    sessionId: string,
    selection: SQL | undefined,
    signal?: AbortSignal,
  ) {
    const rows = await readSqliteRows<TranscriptSqlRow>(
      sqlite,
      sql`
        ${selection ? sql`WITH message_order AS MATERIALIZED (${messageTreeDepthsSql(sessionId)})` : sql``}
        SELECT session.id AS "rowSessionId",
          session.agent_id AS "rowAgentId",
          session.model AS "rowModel",
          session.name AS "rowName",
          session.workspace_folder_id AS "rowWorkspaceFolderId",
          session.is_name_manually_edited AS "rowIsNameManuallyEdited",
          session.runtime_revision AS "rowRuntimeRevision",
          session.last_activity_at AS "rowLastActivityAt",
          session.created_at AS "rowCreatedAt",
          session.updated_at AS "rowUpdatedAt",
          session.forked_from_session_id AS "rowForkedFromSessionId",
          session.fork_boundary_message_id AS "rowForkBoundaryMessageId",
          session.active_node_id AS "rowActiveNodeId",
          agent.name AS "assistantName",
          agent.avatar AS "assistantAvatar",
          ${agentMessageViewSqlColumns}
        FROM agent_session AS session
        LEFT JOIN agent ON agent.id = session.agent_id
        ${
          selection
            ? sql`LEFT JOIN agent_session_message AS message
                ON message.session_id = session.id AND (${selection})
              LEFT JOIN message_order ON message_order.id = message.id`
            : sql`LEFT JOIN (${messagePathRowsSql(sessionId)}) AS selected_path ON 1 = 1
              LEFT JOIN agent_session_message AS message
                ON message.id = selected_path.id AND message.session_id = session.id`
        }
        WHERE session.id = ${sessionId} AND session.deleted_at IS NULL
        ORDER BY ${selection ? sql`message_order.depth ASC, message.id ASC` : sql`selected_path.distance DESC`}
      `,
      signal,
    );
    const messages = await attachAgentSessionMessagePartsAsync(
      sqlite,
      rows.flatMap((row) =>
        row.id === null ? [] : [fromAgentMessageViewSqlRow(row as AgentMessageViewSqlRow)],
      ),
      FULL_MESSAGE_PARTS,
      signal,
    );
    const byId = new Map(messages.map((message) => [message.id, message]));
    return rows.map((row) => ({
      session: toSessionRow(row),
      assistantName: row.assistantName,
      assistantAvatar: row.assistantAvatar,
      message: row.id === null ? null : (byId.get(row.id) ?? null),
    }));
  }

  private async readAround(
    sqlite: SQLiteDatabase,
    sessionId: string,
    messageId: string,
    limit: number,
    settledOnly: boolean,
    aroundMode: 'exact' | undefined,
    partOptions: Parameters<typeof attachAgentSessionMessagePartsAsync>[2],
    signal?: AbortSignal,
  ) {
    const settled = this.settledTurnFilterSql(settledOnly);
    const eligible = sql`message.session_id = ${sessionId} ${settled ? sql`AND (${settled})` : sql``}`;
    const olderCount = Math.floor((limit - 1) / 2);
    const newerCount = limit - 1 - olderCount;
    // Only a branch switch can substitute the nearest visible ancestor. An on-path
    // target filtered out by settledOnly remains unavailable.
    const candidates =
      aroundMode === 'exact'
        ? sql`path.id = ${messageId}`
        : sql`CASE WHEN EXISTS (SELECT 1 FROM selected_path WHERE id = ${messageId})
            THEN path.id = ${messageId}
            ELSE path.id IN (${messagePathIdsSql(sessionId, messageId)})
          END`;
    const window = await readSqliteRows<AgentMessageViewSqlRow & { isTarget: number }>(
      sqlite,
      sql`
        WITH selected_path AS MATERIALIZED (${messagePathRowsSql(sessionId)}),
        target AS MATERIALIZED (
          SELECT path.id, path.distance FROM selected_path AS path
          CROSS JOIN agent_session_message AS message ON message.id = path.id
          WHERE (${candidates}) AND ${eligible}
          ORDER BY path.distance ASC LIMIT 1
        ),
        older AS (
          SELECT path.id, path.distance FROM selected_path AS path
          CROSS JOIN agent_session_message AS message ON message.id = path.id
          WHERE path.distance > (SELECT distance FROM target) AND ${eligible}
          ORDER BY path.distance ASC LIMIT ${olderCount + 1}
        ),
        newer AS (
          SELECT path.id, path.distance FROM selected_path AS path
          CROSS JOIN agent_session_message AS message ON message.id = path.id
          WHERE path.distance < (SELECT distance FROM target) AND ${eligible}
          ORDER BY path.distance DESC LIMIT ${newerCount + 1}
        ),
        page AS (SELECT * FROM target UNION ALL SELECT * FROM older UNION ALL SELECT * FROM newer)
        SELECT ${agentMessageViewSqlColumns}, page.id = (SELECT id FROM target) AS "isTarget"
        FROM page CROSS JOIN agent_session_message AS message ON message.id = page.id
        ORDER BY page.distance ASC
      `,
      signal,
    );
    const targetIndex = window.findIndex((row) => row.isTarget === 1);
    if (targetIndex === -1) throw DataApiErrorFactory.notFound('AgentSessionMessage', messageId);

    const rows = window
      .slice(Math.max(0, targetIndex - newerCount), targetIndex + olderCount + 1)
      .map(fromAgentMessageViewSqlRow);
    const head = rows[0];
    const tail = rows[rows.length - 1];
    return {
      items: await this.withSiblings(
        sqlite,
        sessionId,
        toReadableAgentMessageViews(
          await attachAgentSessionMessagePartsAsync(sqlite, rows, partOptions, signal),
        ),
        signal,
      ),
      ...(window.length - targetIndex - 1 > olderCount
        ? { nextCursor: encodeCursor(tail.createdAt, tail.id) }
        : {}),
      ...(targetIndex > newerCount
        ? { previousCursor: encodeCursor(head.createdAt, head.id) }
        : {}),
    };
  }

  private async readCursorRows(
    sqlite: SQLiteDatabase,
    sessionId: string,
    limit: number,
    direction: 'asc' | 'desc',
    cursor: { key: number; id: string },
    settledOnly: boolean,
    signal?: AbortSignal,
  ): Promise<StoredAgentMessageViewRow[]> {
    // Cursor IDs anchor tree position; reservation timestamps do not encode execution order.
    const settledFilter = this.settledTurnFilterSql(settledOnly);
    const stop = direction === 'asc' ? sql`WHERE path.id <> ${cursor.id}` : sql``;
    // When the cursor is off-branch, the walk reached the root. Subtract the
    // cursor's depth from that distance to put its boundary on the selected path.
    const rows = await readSqliteRows<AgentMessageViewSqlRow>(
      sqlite,
      sql`
        WITH RECURSIVE selected_path(id, parent_id, distance) AS MATERIALIZED (
          SELECT id, parent_id, 0 FROM agent_session_message
          WHERE id = ${activeNodeIdSql(sessionId)} AND session_id = ${sessionId}
          UNION ALL
          SELECT message.id, message.parent_id, path.distance + 1
          FROM selected_path AS path JOIN agent_session_message AS message ON message.id = path.parent_id
          ${stop}
        ), cursor_boundary AS MATERIALIZED (
          SELECT coalesce(
            (SELECT distance FROM selected_path WHERE id = ${cursor.id}),
            (SELECT max(distance) FROM selected_path) - (
              SELECT CASE WHEN count(*) > 0 THEN count(*) - 1 END
              FROM (${messagePathRowsSql(sessionId, cursor.id)})
            )
          ) AS distance
        )
        SELECT ${agentMessageViewSqlColumns}
        FROM selected_path AS path
        CROSS JOIN agent_session_message AS message ON message.id = path.id
        WHERE message.session_id = ${sessionId}
          AND path.distance ${direction === 'asc' ? sql`<` : sql`>`} (SELECT distance FROM cursor_boundary)
          ${settledFilter ? sql`AND (${settledFilter})` : sql``}
        ORDER BY path.distance ${direction === 'asc' ? sql`DESC` : sql`ASC`}
        LIMIT ${limit}
      `,
      signal,
    );
    return rows.map(fromAgentMessageViewSqlRow);
  }

  private async readOlderRows(
    sqlite: SQLiteDatabase,
    sessionId: string,
    limit: number,
    cursorId: string | null,
    settledOnly: boolean,
    signal?: AbortSignal,
  ): Promise<StoredAgentMessageViewRow[] | null> {
    const settledFilter = this.settledTurnFilterSql(settledOnly);
    const eligible = settledFilter
      ? sql`(message.session_id = ${sessionId} AND (${settledFilter}))`
      : sql`message.session_id = ${sessionId}`;
    // included_before is NULL until the cursor is reached; keep the cursor row as an
    // included = 0 marker so an on-branch empty boundary does not fall back to depth order.
    const rows = await readSqliteRows<OlderPageSqlRow>(
      sqlite,
      sql`
        WITH RECURSIVE path(id, parent_id, distance, included_before, included) AS (
          SELECT message.id, message.parent_id, 0,
            CASE WHEN ${cursorId} IS NULL OR message.id = ${cursorId} THEN 0 END,
            CASE WHEN ${cursorId} IS NULL AND ${eligible} THEN 1 ELSE 0 END
          FROM agent_session_message AS message
          WHERE message.id = ${activeNodeIdSql(sessionId)} AND message.session_id = ${sessionId}
          UNION ALL
          SELECT message.id, message.parent_id, path.distance + 1,
            CASE
              WHEN path.included_before IS NOT NULL THEN path.included_before + path.included
              WHEN message.id = ${cursorId} AND message.session_id = ${sessionId} THEN 0
            END,
            CASE WHEN path.included_before IS NOT NULL AND ${eligible} THEN 1 ELSE 0 END
          FROM path JOIN agent_session_message AS message ON message.id = path.parent_id
          WHERE path.included_before IS NULL OR path.included_before + path.included < ${limit}
        ),
        older_page AS (
          SELECT id, distance, included FROM path
          WHERE included = 1 OR (id = ${cursorId} AND included_before = 0)
        )
        SELECT older_page.included AS "included", ${agentMessageViewSqlColumns}
        FROM older_page
        LEFT JOIN agent_session_message AS message
          ON older_page.included = 1 AND message.id = older_page.id
        ORDER BY older_page.distance ASC
      `,
      signal,
    );
    if (cursorId && !rows.length) return null;
    return rows.flatMap((row) =>
      row.included === 1 && row.id !== null
        ? [fromAgentMessageViewSqlRow(row as unknown as AgentMessageViewSqlRow)]
        : [],
    );
  }

  /** Attach every alternative at each branch point the page passes through. */
  private async withSiblings(
    sqlite: SQLiteDatabase,
    sessionId: string,
    items: AgentMessageView[],
    signal?: AbortSignal,
  ): Promise<AgentMessageView[]> {
    if (!items.length) return items;
    const parents = [...new Set(items.flatMap((item) => (item.parentId ? [item.parentId] : [])))];
    const hasRoot = items.some((item) => item.parentId === null);
    // Parent ids already belong to this Session; a Session filter beside them lets SQLite pick
    // the Session index and scan the whole transcript instead of the parent index.
    const predicates: SQL[] = [];
    if (parents.length) predicates.push(sql`parent_id IN (${sqlList(parents)})`);
    if (hasRoot) predicates.push(sql`(parent_id IS NULL AND session_id = ${sessionId})`);
    if (!predicates.length) return items.map((item) => projectAgentMessageDisplay(item));
    const rows = await readSqliteRows<{
      id: string;
      parentId: string | null;
      modelId: string | null;
      status: AgentMessageSibling['status'];
      siblingsGroupId: number;
    }>(
      sqlite,
      sql`
        SELECT id, parent_id AS "parentId", model_id AS "modelId", status,
               siblings_group_id AS "siblingsGroupId"
        FROM agent_session_message
        WHERE ${sql.join(predicates, sql` OR `)}
        ORDER BY created_at ASC, id ASC
      `,
      signal,
    );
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

  private settledTurnFilterSql(settledOnly: boolean): SQL | undefined {
    if (!settledOnly) return undefined;
    return sql`message.status NOT IN ('pending', 'streaming') AND NOT EXISTS (
      SELECT 1 FROM agent_session_message AS unsettled_turn
      WHERE unsettled_turn.session_id = message.session_id
        AND unsettled_turn.turn_id = message.turn_id
        AND unsettled_turn.role = 'assistant'
        AND unsettled_turn.status IN ('pending', 'streaming')
    )`;
  }
}

export const agentSessionMessageService = new AgentSessionMessageService();
