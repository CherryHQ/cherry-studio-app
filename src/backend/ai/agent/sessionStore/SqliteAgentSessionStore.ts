import {
  and,
  asc,
  eq,
  getTableColumns,
  inArray,
  isNotNull,
  isNull,
  notInArray,
  sql,
} from 'drizzle-orm';
import type { SQLiteDatabase } from 'expo-sqlite';
import { ZodError } from 'zod';

import {
  AppStatePolicy,
  BaseService,
  DependsOn,
  Injectable,
  Phase,
  ServicePhase,
} from '@/backend/core/lifecycle';
import { publishDataApiChanges } from '@/backend/data/dataApiChanges';
import type { Database, DbService } from '@/backend/data/db/DbService';
import {
  createSqliteRowDecoder,
  readSqliteRows,
  sqliteSelection,
} from '@/backend/data/db/readSqliteRows';
import {
  agentSessionMessageTable,
  agentSessionTable,
  agentTable,
  createOrderedUuid,
  monotonicUpdateTimestamp,
  userModelTable,
} from '@/backend/data/db/schemas';
import { agentRowPolicy } from '@/backend/data/services/managedResources';
import {
  messagePathIdsSql,
  messagePathRowsSql,
  messageTreeDepthsSql,
  messageTreeOrder,
  newestLeafIdSql,
  sessionNewestLeafIdSql,
} from '@/backend/data/services/utils/agentMessageTree';
import {
  advanceAgentSessionPositionTx,
  attachAgentSessionMessagePartsAsync,
  attachAgentSessionMessagePartsTx,
  copyAgentSessionMessagePartsTx,
  FULL_MESSAGE_PARTS,
  messageHistoryBatches,
  readAgentSessionToolOutputAsync,
  readReasoningPartsAsync,
  RUNTIME_HISTORY_ROW_OVERHEAD_BYTES,
  validMessagePartPayload,
  writeAgentSessionMessagePartsByIdTx,
  writeAgentSessionMessagePartsTx,
} from '@/backend/data/services/utils/agentSessionMessageParts';
import {
  agentMessageViewColumns,
  agentMessageViewSqlColumns,
  fromAgentMessageViewSqlRow,
  toAgentMessageView,
  toReadableAgentMessageViews,
  toAgentSessionView,
  type AgentMessageViewRow,
  type AgentMessageViewSqlRow,
} from '@/backend/data/services/utils/agentSessionRows';
import { requireActiveFolder } from '@/backend/data/services/utils/fileLibraryRows';
import { toSearchableText } from '@/backend/data/services/utils/searchSnippet';
import {
  SubagentDelegationSchema,
  type SubagentTask,
  AgentMessageSiblingSchema,
  AgentProtocolError,
  type AgentMessageSibling,
  type AgentMessageView,
  type AgentReadToolOutputInput,
  type AgentSessionView,
} from '@/shared/contracts/agent';
import type { CloudAutoModelStickyChoice } from '@/shared/contracts/cloud';
import { DataApiErrorFactory } from '@/shared/data/api/errors';
import type { DesktopDispatchSessionRef } from '@/shared/data/types/desktopDispatchTool';
import { SkillActivationSchema } from '@/shared/data/types/skill';
import { applyReplyEdits } from '@/shared/utils/assistantReply';
import { messageTranslationText } from '@/shared/utils/messageTranslation';
import { sha256HexOfText } from '@/shared/utils/sha256';

import { RuntimeCorruptLaneError, type RuntimeContextCheckpoint } from '../runtime';
import type {
  AgentSessionStore,
  ContextCheckpointCursor,
  DeleteTurnInput,
  DeleteTurnResult,
  EditMessageInput,
  EditMessageResult,
  FinalizeAssistantMessageInput,
  ForkedMessageCopy,
  ForkSessionInput,
  ForkSessionResult,
  ReserveAnswerInput,
  ReserveInitialSubmissionInput,
  ReserveInitialSubmissionResult,
  ReserveRetryInput,
  ReserveSubmissionInput,
  ReserveSubmissionResult,
  SaveCompletedMessagePartsInput,
} from './AgentSessionStore';
import { finalizeMessageStats } from './messageSettlement';
const UNSETTLED_MESSAGE_STATUSES = ['pending', 'streaming'] as const;
const agentSessionSelection = sqliteSelection(getTableColumns(agentSessionTable));
const decodeAgentSessionRow = createSqliteRowDecoder(agentSessionTable);
const settledAssistantStatusSql = sql`message.status NOT IN (${sql.join(
  UNSETTLED_MESSAGE_STATUSES.map((status) => sql`${status}`),
  sql`, `,
)})`;
// 50 rows bind fewer parameters than SQLite's historical 999-variable ceiling.
const FORK_INSERT_CHUNK_SIZE = 50;
/**
 * Durable SQLite adapter for {@link AgentSessionStore}
 * (docs/references/agent/agent-persistence.md).
 *
 * Multi-record operations run inside `DbService.withWriteTx()`. Pending rows include queued
 * follow-ups; the Host serializes admission and Pi owns one-at-a-time execution.
 */
@Injectable('AgentSessionStore')
@ServicePhase(Phase.PostReady)
@DependsOn(['DbService'])
@AppStatePolicy('not-applicable')
export class SqliteAgentSessionStore extends BaseService implements AgentSessionStore {
  constructor(private readonly dbService: DbService) {
    super();
  }

  readonly subagents = {
    parentId: async (id: string) => {
      const [row] = await this.dbService.withReadDb((db) =>
        db
          .select({ parentId: agentSessionTable.ownerSessionId })
          .from(agentSessionTable)
          .where(and(eq(agentSessionTable.id, id), isNull(agentSessionTable.deletedAt))),
      );
      return row?.parentId ?? null;
    },
    list: async (parentId: string) =>
      this.dbService.withReadDb((db) =>
        db
          .select({ id: agentSessionTable.id, callId: agentSessionTable.spawnToolCallId })
          .from(agentSessionTable)
          .where(
            and(
              eq(agentSessionTable.ownerSessionId, parentId),
              isNull(agentSessionTable.deletedAt),
            ),
          ),
      ),
    path: async (parentId: string, through: string) => {
      const rows = await this.dbService.withReadDb(async (db) =>
        db.all<{ id: string }>(messagePathIdsSql(parentId, through)),
      );
      return new Set(rows.map(({ id }) => id));
    },
    // A continuation can arrive after a restart. Restore the host-validated delegation record
    // from the settled start tool receipt on this branch; fail closed if it cannot be parsed.
    findStart: async (parentId: string, id: string, through: string) => {
      const rows = await this.dbService.withReadDb(async (db) =>
        db.all<{
          originId: string;
          callId: string;
          delegation: string | null;
        }>(sql`
        WITH path AS (${messagePathIdsSql(parentId, through)}),
        calls AS (
          SELECT part.message_id, part.message_id IN (SELECT id FROM path) AS on_path,
            json_extract(${validMessagePartPayload}, '$.toolRef.name') AS name,
            json_extract(${validMessagePartPayload}, '$.toolCallId') AS call_id,
            json_extract(${validMessagePartPayload}, '$.input.id') AS target,
            json_extract(${validMessagePartPayload}, '$.output.value.delegation') AS delegation
          FROM agent_session_message_part AS part
          WHERE part.session_id = ${parentId} AND part.type = 'dynamic-tool'
            AND json_extract(${validMessagePartPayload}, '$.toolRef.source') = 'meta'
        )
        SELECT calls.message_id AS "originId", calls.call_id AS "callId", calls.delegation
        FROM agent_session AS child
        JOIN calls ON calls.name = 'subagent' AND calls.call_id = child.spawn_tool_call_id
        WHERE child.id = ${id} AND child.owner_session_id = ${parentId} AND child.deleted_at IS NULL AND calls.on_path
          AND NOT EXISTS (
            SELECT 1 FROM calls AS other WHERE NOT other.on_path AND (
              (other.name = 'subagent' AND other.call_id = child.spawn_tool_call_id)
              OR (other.name IN ('retry_subagent','message_subagent') AND other.target = child.id)
            )
          )
        LIMIT 2
      `),
      );
      if (rows.length !== 1) return undefined;
      const row = rows[0]!;
      const delegation = parseDelegationRecord(row.delegation);
      if (!delegation) return undefined;
      return {
        originId: row.originId,
        callId: row.callId,
        ...delegation,
      };
    },
    create: (task: SubagentTask) =>
      this.dbService.withWriteTx(async (tx) => {
        const [parent] = await tx
          .select({ agentId: agentSessionTable.agentId })
          .from(agentSessionTable)
          .where(
            and(
              eq(agentSessionTable.id, task.parentId),
              isNull(agentSessionTable.ownerSessionId),
              isNull(agentSessionTable.deletedAt),
            ),
          );
        if (!parent) throw new Error('Missing parent session.');
        await tx.insert(agentSessionTable).values({
          id: task.id,
          ownerSessionId: task.parentId,
          spawnToolCallId: task.callId,
          agentId: parent.agentId,
          name: task.description,
          isNameManuallyEdited: true,
          model: sql`(SELECT id FROM user_model WHERE id = ${task.modelId})`,
          workspaceFolderId: sql`(SELECT id FROM file_folder WHERE id = ${task.runs[0]!.workspaceFolderId})`,
        });
      }),
  };

  async listUnsettledAssistantMessages() {
    return this.dbService.withReadDb((db) =>
      db
        .select({
          sessionId: agentSessionMessageTable.sessionId,
          assistantMessageId: agentSessionMessageTable.id,
          turnId: agentSessionMessageTable.turnId,
        })
        .from(agentSessionMessageTable)
        .innerJoin(agentSessionTable, eq(agentSessionMessageTable.sessionId, agentSessionTable.id))
        .where(
          and(
            isNull(agentSessionTable.deletedAt),
            eq(agentSessionMessageTable.role, 'assistant'),
            inArray(agentSessionMessageTable.status, [...UNSETTLED_MESSAGE_STATUSES]),
          ),
        )
        .orderBy(agentSessionMessageTable.createdAt, agentSessionMessageTable.id),
    );
  }

  /** @internal Test and legacy-state fixture; product creation uses reserveInitialSubmission. */
  async createEmptySession(input: { agentId: string; name?: string }): Promise<AgentSessionView> {
    return this.dbService.withWriteTx(async (tx) => {
      const [row] = await tx
        .insert(agentSessionTable)
        .values({
          agentId: input.agentId,
          name: input.name ?? '',
          isNameManuallyEdited: input.name !== undefined,
        })
        .returning();
      return toAgentSessionView(row);
    });
  }

  /** Uses `DbService.withRead()`. Call only outside `DbService.withWriteTx()` and `DbService.withRead()` callbacks. */
  async getSession(sessionId: string): Promise<AgentSessionView | null> {
    const [row] = await this.dbService.withRead((sqlite) =>
      readSqliteRows(
        sqlite,
        sql`SELECT ${agentSessionSelection} FROM ${agentSessionTable} WHERE ${and(eq(agentSessionTable.id, sessionId), isNull(agentSessionTable.deletedAt))} LIMIT 1`,
      ),
    );
    return row ? toAgentSessionView(decodeAgentSessionRow(row)) : null;
  }

  /** Uses `DbService.withRead()`. Call only outside `DbService.withWriteTx()` and `DbService.withRead()` callbacks. */
  async getRuntimeRevision(sessionId: string): Promise<number | null> {
    const [row] = await this.dbService.withRead((sqlite) =>
      readSqliteRows<{ revision: number }>(
        sqlite,
        sql`SELECT ${agentSessionTable.runtimeRevision} AS "revision" FROM ${agentSessionTable} WHERE ${and(eq(agentSessionTable.id, sessionId), isNull(agentSessionTable.deletedAt))} LIMIT 1`,
      ),
    );
    return row?.revision ?? null;
  }

  async listActiveSessionIdsByAgent(agentId: string): Promise<string[]> {
    const rows = await this.dbService.withRead((sqlite) =>
      readSqliteRows<{ id: string }>(
        sqlite,
        sql`SELECT ${agentSessionTable.id} FROM ${agentSessionTable} WHERE ${and(eq(agentSessionTable.agentId, agentId), isNull(agentSessionTable.deletedAt))}`,
      ),
    );
    return rows.map((row) => row.id);
  }

  async renameSession(sessionId: string, name: string): Promise<AgentSessionView | null> {
    return this.dbService.withWriteTx(async (tx) => {
      // Renames deliberately do not touch lastActivityAt.
      const [row] = await tx
        .update(agentSessionTable)
        .set({
          name,
          isNameManuallyEdited: true,
          updatedAt: monotonicUpdateTimestamp(agentSessionTable.updatedAt),
        })
        .where(and(eq(agentSessionTable.id, sessionId), isNull(agentSessionTable.deletedAt)))
        .returning();
      return row ? toAgentSessionView(row) : null;
    });
  }

  async renameSessionsForTool(changes: readonly { id: string; title: string; expected: string }[]) {
    const sessions = await this.dbService.withWriteTx(async (tx) => {
      const rows: AgentSessionView[] = [];
      for (const { id, title, expected } of changes) {
        // One transaction: a conflict must roll back earlier renames too.
        const [row] = await tx
          .update(agentSessionTable)
          .set({
            name: title,
            isNameManuallyEdited: true,
            updatedAt: monotonicUpdateTimestamp(agentSessionTable.updatedAt),
          })
          .where(
            and(
              eq(agentSessionTable.id, id),
              eq(agentSessionTable.name, expected),
              inArray(
                agentSessionTable.agentId,
                tx
                  .select({ id: agentTable.id })
                  .from(agentTable)
                  .where(isNull(agentTable.deletedAt)),
              ),
              isNull(agentSessionTable.ownerSessionId),
              isNull(agentSessionTable.deletedAt),
            ),
          )
          .returning();
        if (!row) throw DataApiErrorFactory.conflict('Session title changed.');
        rows.push(toAgentSessionView(row));
      }
      return rows;
    });
    publishDataApiChanges([
      '/agent-sessions',
      ...sessions.flatMap((row) => [
        `/agent-sessions/${row.id}`,
        `/agents/${row.agentId}/sessions`,
      ]),
    ]);
    return sessions;
  }

  async autoRenameSession(
    sessionId: string,
    expectedName: string,
    name: string,
  ): Promise<AgentSessionView | null> {
    const session = await this.dbService.withWriteTx(async (tx) => {
      const [row] = await tx
        .update(agentSessionTable)
        .set({
          name,
          isNameManuallyEdited: false,
          updatedAt: monotonicUpdateTimestamp(agentSessionTable.updatedAt),
        })
        .where(
          and(
            eq(agentSessionTable.id, sessionId),
            isNull(agentSessionTable.deletedAt),
            eq(agentSessionTable.name, expectedName),
            eq(agentSessionTable.isNameManuallyEdited, false),
          ),
        )
        .returning();
      return row ? toAgentSessionView(row) : null;
    });
    if (session) {
      publishDataApiChanges([
        '/agent-sessions',
        `/agent-sessions/${sessionId}`,
        `/agents/${session.agentId}/sessions`,
      ]);
    }
    return session;
  }

  async trashSession(
    sessionId: string,
    expected?: { updatedAt: number; hasForks: boolean },
  ): Promise<boolean> {
    const trashed = await this.dbService.withWriteTx(async (tx) => {
      const [existing] = await tx
        .select({ updatedAt: agentSessionTable.updatedAt })
        .from(agentSessionTable)
        .where(
          and(
            eq(agentSessionTable.id, sessionId),
            isNull(agentSessionTable.ownerSessionId),
            isNull(agentSessionTable.deletedAt),
            expected
              ? inArray(
                  agentSessionTable.agentId,
                  tx
                    .select({ id: agentTable.id })
                    .from(agentTable)
                    .where(isNull(agentTable.deletedAt)),
                )
              : undefined,
          ),
        )
        .limit(1);
      if (!existing) return false;
      if (expected) {
        const [fork] = await tx
          .select({ id: agentSessionTable.id })
          .from(agentSessionTable)
          .where(
            and(
              eq(agentSessionTable.forkedFromSessionId, sessionId),
              isNull(agentSessionTable.deletedAt),
            ),
          )
          .limit(1);
        if (existing.updatedAt !== expected.updatedAt || !!fork !== expected.hasForks)
          throw DataApiErrorFactory.conflict('Session changed.');
      }
      const deletedAt = Date.now();
      // Promote surviving active child forks to independent roots before hiding their source.
      await tx
        .update(agentSessionTable)
        .set({
          forkBoundaryMessageId: null,
          forkedFromSessionId: null,
          updatedAt: monotonicUpdateTimestamp(agentSessionTable.updatedAt),
        })
        .where(
          and(
            eq(agentSessionTable.forkedFromSessionId, sessionId),
            isNull(agentSessionTable.deletedAt),
          ),
        );
      const ownedOrSelfSubquery = tx
        .select({ id: agentSessionTable.id })
        .from(agentSessionTable)
        .where(
          and(
            sql`(${agentSessionTable.id} = ${sessionId} OR ${agentSessionTable.ownerSessionId} = ${sessionId})`,
            isNull(agentSessionTable.deletedAt),
          ),
        );
      const unsettled = and(
        inArray(agentSessionMessageTable.sessionId, ownedOrSelfSubquery),
        eq(agentSessionMessageTable.role, 'assistant'),
        inArray(agentSessionMessageTable.status, [...UNSETTLED_MESSAGE_STATUSES]),
      );
      if (expected) {
        // Recovery can leave an unsettled row even when the Host has no in-memory lane.
        const [running] = await tx
          .select({ id: agentSessionMessageTable.id })
          .from(agentSessionMessageTable)
          .where(unsettled)
          .limit(1);
        if (running) throw DataApiErrorFactory.conflict('Session has unfinished work.');
      } else {
        // Direct deletion also settles recovery-isolated rows so restore starts clean.
        await tx.update(agentSessionMessageTable).set({ status: 'interrupted' }).where(unsettled);
      }
      // Mirror deletion on private delegated subagent sessions owned by this Session so they stay
      // hidden while trashed and recover together if the parent Session is restored.
      await tx
        .update(agentSessionTable)
        .set({
          deletedAt,
          trashedWith: null,
          runtimeRevision: sql`${agentSessionTable.runtimeRevision} + 1`,
          updatedAt: monotonicUpdateTimestamp(agentSessionTable.updatedAt),
        })
        .where(
          and(eq(agentSessionTable.ownerSessionId, sessionId), isNull(agentSessionTable.deletedAt)),
        );
      const [updated] = await tx
        .update(agentSessionTable)
        .set({
          deletedAt,
          trashedWith: null,
          runtimeRevision: sql`${agentSessionTable.runtimeRevision} + 1`,
          updatedAt: monotonicUpdateTimestamp(agentSessionTable.updatedAt),
        })
        .where(and(eq(agentSessionTable.id, sessionId), isNull(agentSessionTable.deletedAt)))
        .returning({ id: agentSessionTable.id });
      return Boolean(updated);
    });
    if (trashed) {
      publishDataApiChanges([
        '/trash',
        '/trash/summary',
        ...(expected ? ['/agent-sessions', `/agent-sessions/${sessionId}`] : []),
      ]);
    }
    return trashed;
  }

  async deleteSession(sessionId: string): Promise<boolean> {
    return this.dbService.withWriteTx(async (tx) => {
      // Advance each surviving fork's row timestamp through Drizzle before the
      // FK's ON DELETE SET NULL fallback can clear the lineage invisibly.
      await tx
        .update(agentSessionTable)
        .set({
          forkBoundaryMessageId: null,
          forkedFromSessionId: null,
          updatedAt: monotonicUpdateTimestamp(agentSessionTable.updatedAt),
        })
        .where(eq(agentSessionTable.forkedFromSessionId, sessionId));
      // Break the tree first: a deep self-FK cascade can exceed SQLite's trigger depth.
      await tx
        .update(agentSessionMessageTable)
        .set({ parentId: null })
        .where(eq(agentSessionMessageTable.sessionId, sessionId));
      // The session FK still removes every message and its FTS entry.
      const deleted = await tx
        .delete(agentSessionTable)
        .where(eq(agentSessionTable.id, sessionId))
        .returning({ id: agentSessionTable.id });
      return deleted.length > 0;
    });
  }

  async reserveInitialSubmission(
    input: ReserveInitialSubmissionInput,
  ): Promise<ReserveInitialSubmissionResult> {
    return this.dbService.withWriteTx(async (tx) => {
      if (input.workspaceFolderId) await requireActiveFolder(tx, input.workspaceFolderId);
      await assertReservationModelsAllowed(tx, input);
      let sessionModelId = input.sessionModelId;
      if (sessionModelId) {
        const [registered] = await tx
          .select({ id: userModelTable.id })
          .from(userModelTable)
          .where(eq(userModelTable.id, sessionModelId))
          .limit(1);
        if (!registered) sessionModelId = undefined;
      }
      const [sessionRow] = await tx
        .insert(agentSessionTable)
        .values({
          id: input.sessionId,
          agentId: input.agentId,
          model: sessionModelId,
          workspaceFolderId: input.workspaceFolderId,
        })
        .returning();
      const { reservedAt, ...reserved } = await insertSubmission(tx, {
        ...input,
        sessionId: sessionRow.id,
        parentMessageId: null,
      });
      const [activeSessionRow] = await tx
        .update(agentSessionTable)
        .set({ lastActivityAt: reservedAt, activeNodeId: reserved.assistantMessage.id })
        .where(eq(agentSessionTable.id, sessionRow.id))
        .returning();
      return { ...reserved, session: toAgentSessionView(activeSessionRow) };
    });
  }

  async reserveSubmission(input: ReserveSubmissionInput): Promise<ReserveSubmissionResult> {
    return this.dbService.withWriteTx(async (tx) => {
      if (input.workspaceFolderId) await requireActiveFolder(tx, input.workspaceFolderId);
      const [session] = await tx
        .select({ id: agentSessionTable.id, activeNodeId: agentSessionTable.activeNodeId })
        .from(agentSessionTable)
        .where(and(eq(agentSessionTable.id, input.sessionId), isNull(agentSessionTable.deletedAt)))
        .limit(1);
      if (!session) {
        throw new Error(`Cannot reserve a submission for an unknown session: ${input.sessionId}`);
      }
      const parentMessageId =
        input.parentMessageId === undefined ? session.activeNodeId : input.parentMessageId;
      if (parentMessageId !== null) {
        const [parent] = await tx
          .select({ id: agentSessionMessageTable.id })
          .from(agentSessionMessageTable)
          .where(
            and(
              eq(agentSessionMessageTable.id, parentMessageId),
              eq(agentSessionMessageTable.sessionId, input.sessionId),
            ),
          )
          .limit(1);
        if (!parent)
          throw new Error('The submission continues from a message that no longer exists.');
      }
      await assertReservationModelsAllowed(tx, input);
      const { reservedAt, ...reserved } = await insertSubmission(tx, { ...input, parentMessageId });
      await tx
        .update(agentSessionTable)
        .set({
          lastActivityAt: sql`max(${agentSessionTable.lastActivityAt}, ${reservedAt})`,
          activeNodeId: reserved.assistantMessage.id,
          updatedAt: monotonicUpdateTimestamp(agentSessionTable.updatedAt),
        })
        .where(eq(agentSessionTable.id, input.sessionId));
      return reserved;
    });
  }

  async reserveAnswer(input: ReserveAnswerInput): Promise<ReserveSubmissionResult> {
    return this.dbService.withWriteTx(async (tx) => {
      const [session] = await tx
        .select({ id: agentSessionTable.id })
        .from(agentSessionTable)
        .where(and(eq(agentSessionTable.id, input.sessionId), isNull(agentSessionTable.deletedAt)))
        .limit(1);
      if (!session)
        throw new Error(`Cannot reserve an answer for an unknown session: ${input.sessionId}`);
      const [user] = await tx
        .select(agentMessageViewColumns)
        .from(agentSessionMessageTable)
        .where(
          and(
            eq(agentSessionMessageTable.id, input.userMessageId),
            eq(agentSessionMessageTable.sessionId, input.sessionId),
          ),
        )
        .limit(1);
      if (!user || user.role !== 'user' || !user.turnId)
        throw new Error('The question to answer no longer exists.');
      await assertReservationModelsAllowed(tx, input);
      const [pos] = await advanceAgentSessionPositionTx(tx, input.sessionId, 1);
      const [assistantRow] = await tx
        .insert(agentSessionMessageTable)
        .values({
          id: input.assistantMessageId,
          sessionId: input.sessionId,
          parentId: user.id,
          pos: pos!,
          replyId: user.id,
          turnId: user.turnId,
          role: 'assistant',
          status: 'pending',
          data: {},
          modelId: input.modelId,
          inferenceSnapshot: input.inferenceSnapshot,
        })
        .returning(agentMessageViewColumns);
      await tx
        .update(agentSessionTable)
        .set({
          lastActivityAt: sql`max(${agentSessionTable.lastActivityAt}, ${assistantRow.createdAt})`,
          activeNodeId: assistantRow.id,
          updatedAt: monotonicUpdateTimestamp(agentSessionTable.updatedAt),
        })
        .where(eq(agentSessionTable.id, input.sessionId));
      return {
        turnId: user.turnId,
        userMessage: toAgentMessageView(
          (await attachAgentSessionMessagePartsTx(tx, [user], FULL_MESSAGE_PARTS))[0]!,
        ),
        assistantMessage: toAgentMessageView({ ...assistantRow, parts: [] }),
        additionalAssistantMessages: [],
      };
    });
  }

  async selectMessage(sessionId: string, messageId: string): Promise<AgentSessionView | null> {
    const session = await this.dbService.withWriteTx(async (tx) => {
      const [active] = await tx
        .select({ id: agentSessionTable.id })
        .from(agentSessionTable)
        .where(and(eq(agentSessionTable.id, sessionId), isNull(agentSessionTable.deletedAt)))
        .limit(1);
      if (!active) return null;
      // Already on the selected branch: keep the current leaf instead of jumping below it.
      const [onPath] = await tx.all<{ id: string }>(
        sql`SELECT id FROM (${messagePathIdsSql(sessionId)}) WHERE id = ${messageId}`,
      );
      const [leaf] = onPath
        ? []
        : await tx.all<{ id: string }>(newestLeafIdSql(sessionId, messageId));
      if (!onPath && !leaf) return null;
      const [row] = leaf
        ? await tx
            .update(agentSessionTable)
            .set({
              activeNodeId: leaf.id,
              updatedAt: monotonicUpdateTimestamp(agentSessionTable.updatedAt),
            })
            .where(eq(agentSessionTable.id, sessionId))
            .returning()
        : await tx.select().from(agentSessionTable).where(eq(agentSessionTable.id, sessionId));
      return row ? toAgentSessionView(row) : null;
    });
    if (session)
      publishDataApiChanges([
        '/agent-sessions',
        `/agent-sessions/${sessionId}`,
        `/agents/${session.agentId}/sessions`,
      ]);
    return session;
  }

  async forkSession(input: ForkSessionInput): Promise<ForkSessionResult> {
    const result = await this.dbService.withWriteTx<ForkSessionResult>(async (tx) => {
      const [source] = await tx
        .select()
        .from(agentSessionTable)
        .where(and(eq(agentSessionTable.id, input.sessionId), isNull(agentSessionTable.deletedAt)))
        .limit(1);
      if (!source) {
        return { status: 'session-not-found' };
      }

      const [anchor] = await tx
        .select({
          createdAt: agentSessionMessageTable.createdAt,
          id: agentSessionMessageTable.id,
          role: agentSessionMessageTable.role,
          stats: agentSessionMessageTable.stats,
          status: agentSessionMessageTable.status,
        })
        .from(agentSessionMessageTable)
        .where(
          and(
            eq(agentSessionMessageTable.id, input.fromMessageId),
            eq(agentSessionMessageTable.sessionId, input.sessionId),
          ),
        )
        .limit(1);
      if (!anchor) {
        return { status: 'message-not-found' };
      }
      if ((UNSETTLED_MESSAGE_STATUSES as readonly string[]).includes(anchor.status)) {
        return { status: 'fork-point-unsettled' };
      }

      // The copy is the anchor's ancestor chain, in transcript order.
      const order = messageTreeOrder(tx, input.sessionId);
      const copied = await tx
        .with(order)
        .select({
          createdAt: agentSessionMessageTable.createdAt,
          data: agentSessionMessageTable.data,
          error: agentSessionMessageTable.error,
          id: agentSessionMessageTable.id,
          inferenceSnapshot: agentSessionMessageTable.inferenceSnapshot,
          modelId: agentSessionMessageTable.modelId,
          role: agentSessionMessageTable.role,
          searchableText: agentSessionMessageTable.searchableText,
          stats: agentSessionMessageTable.stats,
          status: agentSessionMessageTable.status,
          turnId: agentSessionMessageTable.turnId,
        })
        .from(agentSessionMessageTable)
        .innerJoin(order, eq(order.id, agentSessionMessageTable.id))
        .where(
          and(
            eq(agentSessionMessageTable.sessionId, input.sessionId),
            // An unsettled assistant row would arrive as a placeholder that
            // nothing will ever settle: boot reconciliation only reaches rows
            // that were unsettled when the process died.
            notInArray(agentSessionMessageTable.status, [...UNSETTLED_MESSAGE_STATUSES]),
            sql`${agentSessionMessageTable.id} IN (${messagePathIdsSql(input.sessionId, anchor.id)})`,
          ),
        )
        .orderBy(asc(order.depth), agentSessionMessageTable.id);

      const [forked] = await tx
        .insert(agentSessionTable)
        .values({
          agentId: source.agentId,
          lastPos: copied.length,
          model: source.model,
          workspaceFolderId: source.workspaceFolderId,
          forkedFromSessionId: source.id,
          // A fork copies history but creates no conversation activity of its
          // own. Keep the last included message's original activity time.
          lastActivityAt:
            anchor.role === 'assistant'
              ? (anchor.stats?.runtimeTiming?.completedAt ?? anchor.createdAt)
              : anchor.createdAt,
          // Keep the source title until the fork admits its own first input.
          name: input.name ?? source.name,
          isNameManuallyEdited: false,
        })
        .returning();

      const forkedTurnIds = new Map<string, string>();
      const messageCopies: ForkedMessageCopy[] = [];
      let forkBoundaryMessageId: string | undefined;
      let parentId: string | null = null;
      // Ids are generated here in transcript order, so they stay monotonic
      // across the chunked multi-row inserts below. The copy is one straight
      // branch: each row's parent is the previous copied row.
      const copiedIds = new Map(copied.map((row) => [row.id, createOrderedUuid()]));
      let nearestUserId: string | null = null;
      const copiedRows = copied.map((row, index) => {
        const copiedMessageId = copiedIds.get(row.id)!;
        const copiedParentId = parentId;
        parentId = copiedMessageId;
        if (row.role === 'user') nearestUserId = copiedMessageId;
        const copiedTurnId = reissueTurnId(forkedTurnIds, row.turnId);
        messageCopies.push({
          source: { id: row.id, turnId: row.turnId },
          target: { id: copiedMessageId, turnId: copiedTurnId },
        });
        if (row.id === anchor.id) {
          forkBoundaryMessageId = copiedMessageId;
        }
        return {
          // Deliberate exception to the "never write createdAt" rule in
          // `_columnHelpers.ts`: the fork presents the same history, so its
          // rows keep the moment they were originally written. Parent links
          // preserve execution order even when queued inputs were steered.
          createdAt: row.createdAt,
          data: row.data,
          error: row.error,
          id: copiedMessageId,
          parentId: copiedParentId,
          pos: index + 1,
          replyId: row.role === 'assistant' ? nearestUserId : null,
          inferenceSnapshot: row.inferenceSnapshot,
          modelId: row.modelId,
          role: row.role,
          searchableText: row.searchableText,
          sessionId: forked.id,
          stats: row.stats,
          status: row.status,
          // contextCheckpoint is deliberately dropped: it is a Runtime-private
          // artifact anchored to a turn id that this copy no longer carries, so
          // the fork's first execution replays full history instead.
          turnId: copiedTurnId,
        };
      });
      for (let index = 0; index < copiedRows.length; index += FORK_INSERT_CHUNK_SIZE) {
        await tx
          .insert(agentSessionMessageTable)
          .values(copiedRows.slice(index, index + FORK_INSERT_CHUNK_SIZE));
      }

      for (const row of copied) {
        await copyAgentSessionMessagePartsTx(
          tx,
          row.id,
          {
            sessionId: forked.id,
            messageId: copiedIds.get(row.id)!,
            timestampMs: row.createdAt,
          },
          copiedIds,
        );
      }

      if (!forkBoundaryMessageId) {
        throw new Error('Fork transcript is missing its settled boundary message.');
      }
      const [forkedWithBoundary] = await tx
        .update(agentSessionTable)
        .set({ forkBoundaryMessageId, activeNodeId: forkBoundaryMessageId })
        .where(eq(agentSessionTable.id, forked.id))
        .returning();

      return { session: toAgentSessionView(forkedWithBoundary), status: 'forked', messageCopies };
    });
    if (result.status === 'forked') {
      publishDataApiChanges([
        '/agent-sessions',
        `/agent-sessions/${result.session.id}`,
        `/agent-sessions/${input.sessionId}`,
        `/agents/${result.session.agentId}/sessions`,
      ]);
    }
    return result;
  }

  async discardQueuedTurn(input: DeleteTurnInput): Promise<string[]> {
    return this.dbService.withWriteTx(async (tx) => {
      const rows = await tx
        .select({
          id: agentSessionMessageTable.id,
          parentId: agentSessionMessageTable.parentId,
          role: agentSessionMessageTable.role,
          status: agentSessionMessageTable.status,
        })
        .from(agentSessionMessageTable)
        .where(
          and(
            eq(agentSessionMessageTable.sessionId, input.sessionId),
            eq(agentSessionMessageTable.turnId, input.turnId),
          ),
        );
      if (!rows.some((row) => row.role === 'assistant' && row.status === 'pending')) return [];
      await removeTurnRows(tx, input.sessionId, rows);
      return rows.map((row) => row.id);
    });
  }

  async syncInputParents(
    sessionId: string,
    inputs: readonly {
      userMessageId: string;
      assistantMessageId: string;
      parentMessageId: string | null;
    }[],
    selection?: { from: string; to: string },
  ): Promise<boolean> {
    if (!inputs.length) return false;
    const userIds = [...new Set(inputs.map((input) => input.userMessageId))];
    const existingRows = await this.dbService.withReadDb((db) =>
      db
        .select({
          id: agentSessionMessageTable.id,
          parentId: agentSessionMessageTable.parentId,
        })
        .from(agentSessionMessageTable)
        .where(
          and(
            eq(agentSessionMessageTable.sessionId, sessionId),
            eq(agentSessionMessageTable.role, 'user'),
            inArray(agentSessionMessageTable.id, userIds),
          ),
        ),
    );
    const existingById = new Map(existingRows.map((row) => [row.id, row.parentId ?? null]));
    const hasParentDiff = inputs.some(
      (input) =>
        existingById.has(input.userMessageId) &&
        existingById.get(input.userMessageId) !== input.parentMessageId,
    );
    const hasSelectionChange = Boolean(selection && selection.from !== selection.to);
    if (!hasParentDiff && !hasSelectionChange) return false;

    const changed = await this.dbService.withWriteTx(async (tx) => {
      let updated = false;
      const currentRows = await tx
        .select({
          id: agentSessionMessageTable.id,
          parentId: agentSessionMessageTable.parentId,
        })
        .from(agentSessionMessageTable)
        .where(
          and(
            eq(agentSessionMessageTable.sessionId, sessionId),
            eq(agentSessionMessageTable.role, 'user'),
            inArray(agentSessionMessageTable.id, userIds),
          ),
        );
      const currentById = new Map(currentRows.map((row) => [row.id, row.parentId ?? null]));
      for (const input of inputs) {
        if (
          !currentById.has(input.userMessageId) ||
          currentById.get(input.userMessageId) === input.parentMessageId
        )
          continue;
        // A removed reservation may belong to a discarded working copy. Never restore a
        // dangling parent while reconciling receipts during recovery.
        if (input.parentMessageId) {
          const [parent] = await tx
            .select({ id: agentSessionMessageTable.id })
            .from(agentSessionMessageTable)
            .where(
              and(
                eq(agentSessionMessageTable.id, input.parentMessageId),
                eq(agentSessionMessageTable.sessionId, sessionId),
              ),
            )
            .limit(1);
          if (!parent) continue;
        }
        await tx
          .update(agentSessionMessageTable)
          .set({ parentId: input.parentMessageId })
          .where(
            and(
              eq(agentSessionMessageTable.sessionId, sessionId),
              eq(agentSessionMessageTable.id, input.userMessageId),
              eq(agentSessionMessageTable.role, 'user'),
            ),
          );
        currentById.set(input.userMessageId, input.parentMessageId);
        updated = true;
      }
      // A relationship repair never infers a user selection, particularly across model lanes.
      if (hasSelectionChange && selection) {
        const [session] = await tx
          .select({ activeNodeId: agentSessionTable.activeNodeId })
          .from(agentSessionTable)
          .where(eq(agentSessionTable.id, sessionId))
          .limit(1);
        if (session?.activeNodeId === selection.from) {
          const [target] = await tx
            .select({ id: agentSessionMessageTable.id })
            .from(agentSessionMessageTable)
            .where(
              and(
                eq(agentSessionMessageTable.id, selection.to),
                eq(agentSessionMessageTable.sessionId, sessionId),
              ),
            )
            .limit(1);
          if (target) {
            await tx
              .update(agentSessionTable)
              .set({
                activeNodeId: selection.to,
                updatedAt: monotonicUpdateTimestamp(agentSessionTable.updatedAt),
              })
              .where(
                and(
                  eq(agentSessionTable.id, sessionId),
                  eq(agentSessionTable.activeNodeId, selection.from),
                ),
              );
            updated = true;
          }
        }
      }
      return updated;
    });
    if (changed)
      publishDataApiChanges([
        `/agent-sessions/${sessionId}`,
        `/agent-sessions/${sessionId}/messages`,
      ]);
    return changed;
  }

  async editMessage(input: EditMessageInput): Promise<EditMessageResult> {
    const result = await this.dbService.withWriteTx(async (tx): Promise<EditMessageResult> => {
      const [session] = await tx
        .select()
        .from(agentSessionTable)
        .where(and(eq(agentSessionTable.id, input.sessionId), isNull(agentSessionTable.deletedAt)))
        .limit(1);
      if (!session) return { status: 'session-not-found' };
      const [source] = await tx
        .select(agentMessageViewColumns)
        .from(agentSessionMessageTable)
        .where(
          and(
            eq(agentSessionMessageTable.sessionId, input.sessionId),
            eq(agentSessionMessageTable.id, input.messageId),
          ),
        )
        .limit(1);
      if (!source) return { status: 'message-not-found' };
      const [unsettled] = await tx
        .select({ id: agentSessionMessageTable.id })
        .from(agentSessionMessageTable)
        .where(
          and(
            eq(agentSessionMessageTable.sessionId, input.sessionId),
            inArray(agentSessionMessageTable.status, [...UNSETTLED_MESSAGE_STATUSES]),
          ),
        )
        .limit(1);
      const [assembled] = await attachAgentSessionMessagePartsTx(tx, [source], FULL_MESSAGE_PARTS);
      const parts = applyReplyEdits(toRuntimeMessageView(assembled!).parts, input.parts);
      if (
        session.runtimeRevision !== input.expectedRevision ||
        source.role !== 'assistant' ||
        source.status !== 'success' ||
        !source.turnId ||
        unsettled ||
        !parts
      )
        return { status: 'conflict' };

      const [firstRow] = await tx
        .select({ createdAt: agentSessionMessageTable.createdAt, id: agentSessionMessageTable.id })
        .from(agentSessionMessageTable)
        .where(
          and(
            eq(agentSessionMessageTable.sessionId, input.sessionId),
            eq(agentSessionMessageTable.turnId, source.turnId),
          ),
        )
        .orderBy(agentSessionMessageTable.createdAt, agentSessionMessageTable.id)
        .limit(1);
      // Later checkpoints may retain the old answer verbatim. Rebuilding falls back to an earlier
      // one and replays the edited transcript unless a copy provides a refreshed checkpoint.
      await clearCheckpointsFrom(tx, input.sessionId, firstRow!);
      const data = { ...source.data };
      delete data.translations;
      const [row] = await tx
        .update(agentSessionMessageTable)
        .set({
          data,
          stats: source.stats ? { ...source.stats, contextTokens: undefined } : null,
        })
        .where(eq(agentSessionMessageTable.id, source.id))
        .returning(agentMessageViewColumns);
      await writeAgentSessionMessagePartsTx(tx, {
        sessionId: input.sessionId,
        messageId: row.id,
        parts,
        timestampMs: row.updatedAt,
      });
      for (const { assistantMessageId, checkpoint } of input.contextCheckpoints)
        await tx
          .update(agentSessionMessageTable)
          .set({ contextCheckpoint: checkpoint })
          .where(
            and(
              eq(agentSessionMessageTable.sessionId, input.sessionId),
              eq(agentSessionMessageTable.id, assistantMessageId),
              eq(agentSessionMessageTable.turnId, checkpoint.anchorTurnId),
              eq(agentSessionMessageTable.role, 'assistant'),
              notInArray(agentSessionMessageTable.status, [...UNSETTLED_MESSAGE_STATUSES]),
            ),
          );

      await tx
        .update(agentSessionTable)
        .set({
          runtimeRevision: input.expectedRevision + 1,
          lastActivityAt: Date.now(),
          updatedAt: monotonicUpdateTimestamp(agentSessionTable.updatedAt),
        })
        .where(eq(agentSessionTable.id, session.id));
      return { status: 'edited', message: toAgentMessageView({ ...row, parts }) };
    });
    if (result.status === 'edited')
      publishDataApiChanges([
        '/agent-sessions',
        `/agent-sessions/${input.sessionId}`,
        `/agent-sessions/${input.sessionId}/messages`,
      ]);
    return result;
  }

  async deleteTurn(input: DeleteTurnInput): Promise<DeleteTurnResult> {
    const result = await this.dbService.withWriteTx(async (tx): Promise<DeleteTurnResult> => {
      const [session] = await tx
        .select({
          id: agentSessionTable.id,
          activeNodeId: agentSessionTable.activeNodeId,
          forkBoundaryMessageId: agentSessionTable.forkBoundaryMessageId,
        })
        .from(agentSessionTable)
        .where(and(eq(agentSessionTable.id, input.sessionId), isNull(agentSessionTable.deletedAt)))
        .limit(1);
      if (!session) {
        return { status: 'session-not-found' };
      }

      let turnRows = await tx
        .select({
          createdAt: agentSessionMessageTable.createdAt,
          id: agentSessionMessageTable.id,
          parentId: agentSessionMessageTable.parentId,
          role: agentSessionMessageTable.role,
          status: agentSessionMessageTable.status,
        })
        .from(agentSessionMessageTable)
        .where(
          and(
            eq(agentSessionMessageTable.sessionId, input.sessionId),
            eq(agentSessionMessageTable.turnId, input.turnId),
          ),
        )
        .orderBy(agentSessionMessageTable.createdAt, agentSessionMessageTable.id);
      if (turnRows.length === 0) {
        return { status: 'turn-not-found' };
      }
      const answer = input.messageId
        ? turnRows.find((row) => row.id === input.messageId && row.role === 'assistant')
        : undefined;
      if (input.messageId && !answer) return { status: 'turn-not-found' };
      const branchDeleted = Boolean(
        answer &&
        turnRows.some(
          (row) =>
            row.role === 'assistant' && row.id !== answer.id && row.parentId === answer.parentId,
        ),
      );
      if (branchDeleted) {
        turnRows = await tx.all<(typeof turnRows)[number]>(sql`
          WITH RECURSIVE branch(id) AS (
            SELECT id FROM agent_session_message
            WHERE session_id = ${input.sessionId} AND id = ${answer!.id}
            UNION ALL
            SELECT child.id FROM agent_session_message AS child
            JOIN branch ON child.parent_id = branch.id
            WHERE child.session_id = ${input.sessionId}
          )
          SELECT id, parent_id AS "parentId", role, status, created_at AS "createdAt"
          FROM agent_session_message WHERE id IN (SELECT id FROM branch)
          ORDER BY created_at, id
        `);
      }
      if (
        turnRows.some((row) =>
          (UNSETTLED_MESSAGE_STATUSES as readonly string[]).includes(row.status),
        )
      ) {
        return { status: 'turn-unsettled' };
      }

      await clearCheckpointsFrom(tx, input.sessionId, turnRows[0]!);

      const deletedMessageIds = turnRows.map((row) => row.id);
      const deletedIds = new Set(deletedMessageIds);
      await tx
        .update(agentSessionTable)
        .set({
          runtimeRevision: sql`${agentSessionTable.runtimeRevision} + 1`,
          updatedAt: monotonicUpdateTimestamp(agentSessionTable.updatedAt),
          ...(session.forkBoundaryMessageId && deletedIds.has(session.forkBoundaryMessageId)
            ? { forkBoundaryMessageId: null }
            : {}),
        })
        .where(eq(agentSessionTable.id, input.sessionId));
      if (branchDeleted) {
        // Break every edge before deleting: deep histories must not depend on SQLite's
        // trigger depth, and each batch stays below its historical parameter limit.
        const batchSize = 200;
        for (let offset = 0; offset < deletedMessageIds.length; offset += batchSize) {
          await tx
            .update(agentSessionMessageTable)
            .set({ parentId: null })
            .where(
              inArray(
                agentSessionMessageTable.id,
                deletedMessageIds.slice(offset, offset + batchSize),
              ),
            );
        }
        for (let offset = 0; offset < deletedMessageIds.length; offset += batchSize) {
          await tx
            .delete(agentSessionMessageTable)
            .where(
              inArray(
                agentSessionMessageTable.id,
                deletedMessageIds.slice(offset, offset + batchSize),
              ),
            );
        }
        if (session.activeNodeId && deletedIds.has(session.activeNodeId)) {
          const [leaf] = await tx.all<{ id: string }>(
            newestLeafIdSql(input.sessionId, answer!.parentId!),
          );
          await tx
            .update(agentSessionTable)
            .set({
              activeNodeId: leaf?.id ?? null,
              updatedAt: monotonicUpdateTimestamp(agentSessionTable.updatedAt),
            })
            .where(eq(agentSessionTable.id, input.sessionId));
        }
      } else {
        await removeTurnRows(tx, input.sessionId, turnRows);
      }

      // Creation order can differ from completion order for parallel or steered inputs.
      // Only removing the latest surviving activity should rewind Session recency.
      const [remaining] = await tx
        .select({
          lastActivityAt: sql<number | null>`max(CASE
            WHEN ${agentSessionMessageTable.role} = 'assistant' THEN
              coalesce(json_extract(${agentSessionMessageTable.stats}, '$.runtimeTiming.completedAt'),
                ${agentSessionMessageTable.createdAt})
            ELSE ${agentSessionMessageTable.createdAt}
          END)`,
        })
        .from(agentSessionMessageTable)
        .where(eq(agentSessionMessageTable.sessionId, input.sessionId));
      if (remaining && remaining.lastActivityAt !== null) {
        await tx
          .update(agentSessionTable)
          .set({
            lastActivityAt: remaining.lastActivityAt,
            updatedAt: monotonicUpdateTimestamp(agentSessionTable.updatedAt),
          })
          .where(eq(agentSessionTable.id, input.sessionId));
      }

      return {
        deletedMessageIds,
        status: 'deleted',
        ...(branchDeleted ? { branchDeleted: true as const } : {}),
      };
    });
    if (result.status === 'deleted') {
      publishDataApiChanges(['/agent-sessions', `/agent-sessions/${input.sessionId}`]);
    }
    return result;
  }

  async reserveRetry(input: ReserveRetryInput): Promise<ReserveSubmissionResult> {
    return this.dbService.withWriteTx(async (tx) => {
      const [active] = await tx
        .select({ id: agentSessionTable.id })
        .from(agentSessionTable)
        .where(and(eq(agentSessionTable.id, input.sessionId), isNull(agentSessionTable.deletedAt)))
        .limit(1);
      if (!active)
        throw new Error(`Cannot reserve a retry for an unknown session: ${input.sessionId}`);
      // Only a settled leaf answer is replaceable: nothing below it responds to it.
      const [source] = await tx
        .select(agentMessageViewColumns)
        .from(agentSessionMessageTable)
        .where(
          and(
            eq(agentSessionMessageTable.sessionId, input.sessionId),
            eq(agentSessionMessageTable.id, input.assistantMessageId),
          ),
        )
        .limit(1);
      const [user] = source?.parentId
        ? await tx
            .select(agentMessageViewColumns)
            .from(agentSessionMessageTable)
            .where(eq(agentSessionMessageTable.id, source.parentId))
            .limit(1)
        : [];
      const [child] = await tx
        .select({ id: agentSessionMessageTable.id })
        .from(agentSessionMessageTable)
        .where(eq(agentSessionMessageTable.parentId, input.assistantMessageId))
        .limit(1);
      if (
        !source ||
        source.role !== 'assistant' ||
        (UNSETTLED_MESSAGE_STATUSES as readonly string[]).includes(source.status) ||
        child ||
        !user ||
        user.id !== input.userMessageId ||
        user.role !== 'user' ||
        !source.turnId ||
        user.turnId !== source.turnId
      ) {
        throw new Error('The retry source is not a settled leaf answer of this session.');
      }
      await assertReservationModelsAllowed(tx, input);
      const turnId = createOrderedUuid();
      const [userRow] = await tx
        .update(agentSessionMessageTable)
        .set({
          turnId,
        })
        .where(eq(agentSessionMessageTable.id, user.id))
        .returning(agentMessageViewColumns);
      // Reissued so the replacement execution's own part ids cannot collide
      // with a retained one carried over from the previous attempt.
      const retainedParts = input.assistantParts.map((part, index) => ({
        ...part,
        id: `retained-${turnId}-${index}`,
      }));
      const values = {
        turnId,
        status: 'pending',
        error: null,
        // The only summary that could cover the replaced answer is its own:
        // it is the last message, so earlier checkpoints stay valid.
        contextCheckpoint: null,
        modelId: input.modelId,
        inferenceSnapshot: input.inferenceSnapshot,
        // Provider totals belong to the immutable invocation ledger. Only runtime timing resets.
        stats: source.stats
          ? { ...source.stats, runtimeTiming: undefined, contextTokens: undefined }
          : null,
      };
      const [assistantRow] = await tx
        .update(agentSessionMessageTable)
        .set(values)
        .where(eq(agentSessionMessageTable.id, source.id))
        .returning(agentMessageViewColumns);
      await writeAgentSessionMessagePartsTx(tx, {
        sessionId: input.sessionId,
        messageId: userRow.id,
        parts: input.userParts,
        timestampMs: userRow.updatedAt,
      });
      await writeAgentSessionMessagePartsTx(tx, {
        sessionId: input.sessionId,
        messageId: assistantRow.id,
        parts: retainedParts,
        timestampMs: assistantRow.updatedAt,
      });
      // Sibling answers keep their own correlation with the question's previous turn id.
      await tx
        .update(agentSessionMessageTable)
        .set({ turnId })
        .where(
          and(
            eq(agentSessionMessageTable.sessionId, input.sessionId),
            eq(agentSessionMessageTable.turnId, source.turnId),
          ),
        );
      await tx
        .update(agentSessionTable)
        .set({
          lastActivityAt: Date.now(),
          runtimeRevision: sql`${agentSessionTable.runtimeRevision} + 1`,
          activeNodeId: source.id,
          updatedAt: monotonicUpdateTimestamp(agentSessionTable.updatedAt),
        })
        .where(eq(agentSessionTable.id, input.sessionId));
      return {
        turnId,
        userMessage: toAgentMessageView({ ...userRow, parts: input.userParts }),
        assistantMessage: toAgentMessageView({ ...assistantRow, parts: retainedParts }),
        additionalAssistantMessages: [],
      };
    });
  }

  async listMessages(sessionId: string, through?: string | null): Promise<AgentMessageView[]> {
    return this.dbService.withReadDb(async (db) => {
      const order = messageTreeOrder(db, sessionId);
      const rows = await db
        .with(order)
        .select(agentMessageViewColumns)
        .from(agentSessionMessageTable)
        .innerJoin(agentSessionTable, eq(agentSessionMessageTable.sessionId, agentSessionTable.id))
        .innerJoin(order, eq(order.id, agentSessionMessageTable.id))
        .where(
          and(
            isNull(agentSessionTable.deletedAt),
            eq(agentSessionMessageTable.sessionId, sessionId),
            sql`${agentSessionMessageTable.id} IN (${messagePathIdsSql(sessionId, through)})`,
          ),
        )
        .orderBy(asc(order.depth), agentSessionMessageTable.id);
      return (await attachAgentSessionMessagePartsTx(db, rows, FULL_MESSAGE_PARTS)).map(
        toAgentMessageView,
      );
    });
  }

  async getMessage(
    sessionId: string,
    messageId: string,
    options?: { tolerateInvalidParts?: boolean },
  ): Promise<AgentMessageView | null> {
    return this.dbService.withReadDb(async (db) => {
      const [row] = await db
        .select(agentMessageViewColumns)
        .from(agentSessionMessageTable)
        .innerJoin(agentSessionTable, eq(agentSessionMessageTable.sessionId, agentSessionTable.id))
        .where(
          and(
            isNull(agentSessionTable.deletedAt),
            eq(agentSessionMessageTable.sessionId, sessionId),
            eq(agentSessionMessageTable.id, messageId),
          ),
        )
        .limit(1);
      if (!row) return null;
      const [assembled] = await attachAgentSessionMessagePartsTx(db, [row], FULL_MESSAGE_PARTS);
      if (options?.tolerateInvalidParts) {
        return toReadableAgentMessageViews([assembled!])[0] ?? null;
      }
      return toRuntimeMessageView(assembled!);
    });
  }

  readToolOutput(lookup: AgentReadToolOutputInput, signal?: AbortSignal) {
    return this.dbService.withRead(
      (sqlite) => readAgentSessionToolOutputAsync(sqlite, lookup, signal),
      signal,
    );
  }

  readReasoningParts(sessionId: string, messageId: string, signal?: AbortSignal) {
    return this.dbService.withRead(
      (sqlite) => readReasoningPartsAsync(sqlite, sessionId, messageId, signal),
      signal,
    );
  }

  async listTurnMessages(sessionId: string, turnId: string): Promise<AgentMessageView[]> {
    return this.dbService.withReadDb(async (db) => {
      const rows = await db
        .select(agentMessageViewColumns)
        .from(agentSessionMessageTable)
        .where(
          and(
            eq(agentSessionMessageTable.sessionId, sessionId),
            eq(agentSessionMessageTable.turnId, turnId),
          ),
        )
        .orderBy(agentSessionMessageTable.createdAt, agentSessionMessageTable.id);
      return (await attachAgentSessionMessagePartsTx(db, rows, FULL_MESSAGE_PARTS)).map(
        toAgentMessageView,
      );
    });
  }

  async listBranchSiblings(
    sessionId: string,
    parentId: string | null,
  ): Promise<AgentMessageSibling[]> {
    const rows = await this.dbService.withReadDb((db) =>
      db
        .select({
          id: agentSessionMessageTable.id,
          modelId: agentSessionMessageTable.modelId,
          status: agentSessionMessageTable.status,
          siblingsGroupId: agentSessionMessageTable.siblingsGroupId,
        })
        .from(agentSessionMessageTable)
        .where(
          and(
            eq(agentSessionMessageTable.sessionId, sessionId),
            parentId === null
              ? isNull(agentSessionMessageTable.parentId)
              : eq(agentSessionMessageTable.parentId, parentId),
          ),
        )
        .orderBy(agentSessionMessageTable.createdAt, agentSessionMessageTable.id),
    );
    return rows.map((row) => AgentMessageSiblingSchema.parse(row));
  }

  async hasChildren(sessionId: string, messageId: string): Promise<boolean> {
    const [child] = await this.dbService.withReadDb((db) =>
      db
        .select({ id: agentSessionMessageTable.id })
        .from(agentSessionMessageTable)
        .where(
          and(
            eq(agentSessionMessageTable.sessionId, sessionId),
            eq(agentSessionMessageTable.parentId, messageId),
          ),
        )
        .limit(1),
    );
    return child !== undefined;
  }

  /**
   * Both rebuild reads go through Expo's async reader: Drizzle's Expo driver
   * reads synchronously, and these scan every message of the Session.
   */
  async loadRuntimeTurnContext(
    sessionId: string,
    afterTurnId: string | null,
    through?: string | null,
    options?: {
      includeReferencedFiles?: boolean;
      signal?: AbortSignal;
      replayFromUserMessageId?: string;
      resumeTurnId?: string;
    },
  ) {
    return this.dbService.withRead(async (sqlite) => {
      const signal = options?.signal;
      const replayFrom = options?.replayFromUserMessageId;
      const resumeTurnId = options?.resumeTurnId;
      // Keep the checkpoint owner on the selected path. A bounded prefix may restart
      // earlier, but never jump over the owner or resume in another branch.
      const [anchor] =
        afterTurnId === null
          ? []
          : await readSqliteRows<{ distance: number }>(
              sqlite,
              sql`
              WITH path AS MATERIALIZED (${messagePathRowsSql(sessionId, through)})
              SELECT ${replayFrom ? sql`retained.distance + 1` : sql`path.distance`} AS "distance"
              FROM path
              JOIN agent_session_message AS message ON message.id = path.id
              ${
                replayFrom
                  ? sql`JOIN path AS retained ON retained.id = ${replayFrom}
                AND retained.distance >= path.distance
                JOIN agent_session_message AS first ON first.id = retained.id
                AND first.session_id = ${sessionId} AND first.role = 'user'`
                  : sql``
              }
              WHERE message.session_id = ${sessionId} AND message.turn_id = ${afterTurnId}
              ${
                resumeTurnId
                  ? sql`AND EXISTS (
                      SELECT 1 FROM path AS resumed
                      JOIN agent_session_message AS split ON split.id = resumed.id
                      WHERE resumed.distance < path.distance AND split.session_id = message.session_id
                        AND split.turn_id = ${resumeTurnId} AND split.turn_id != message.turn_id
                    )`
                  : sql``
              }
              ORDER BY path.distance ASC, message.id DESC
              LIMIT 1
            `,
              signal,
            );
      const anchorFound = afterTurnId === null || anchor !== undefined;
      const orderedNodes = await readSqliteRows<{ id: string; rowBytes: number }>(
        sqlite,
        sql`
        WITH path AS MATERIALIZED (${messagePathRowsSql(sessionId, through)})
        SELECT path.id AS "id",
          octet_length(message.data)
            + COALESCE(octet_length(message.stats), 0)
            + COALESCE(octet_length(message.inference_snapshot), 0)
            + COALESCE((SELECT sum(octet_length(payload) + ${RUNTIME_HISTORY_ROW_OVERHEAD_BYTES})
                FROM agent_session_message_part WHERE message_id = path.id), 0)
            + COALESCE((SELECT sum(octet_length(output) + ${RUNTIME_HISTORY_ROW_OVERHEAD_BYTES})
                FROM agent_session_tool_output WHERE message_id = path.id), 0)
            + ${RUNTIME_HISTORY_ROW_OVERHEAD_BYTES} AS "rowBytes"
        FROM path
        JOIN agent_session_message AS message ON message.id = path.id
        WHERE message.session_id = ${sessionId}
          ${anchor ? sql`AND path.distance < ${anchor.distance}` : sql``}
        ORDER BY path.distance DESC, message.id ASC
      `,
        signal,
      );
      const history: AgentMessageView[] = [];
      for (const batch of messageHistoryBatches(orderedNodes)) {
        const batchIds = batch.map(({ id }) => id);
        const rows = await readSqliteRows<AgentMessageViewSqlRow>(
          sqlite,
          sql`
          SELECT ${agentMessageViewSqlColumns}
          FROM agent_session_message AS message
          WHERE message.session_id = ${sessionId}
            AND message.id IN (${sql.join(
              batchIds.map((id) => sql`${id}`),
              sql`, `,
            )})
        `,
          signal,
        );
        const assembled = await attachAgentSessionMessagePartsAsync(
          sqlite,
          rows.map(fromAgentMessageViewSqlRow),
          FULL_MESSAGE_PARTS,
          signal,
        );
        const byId = new Map(assembled.map((row) => [row.id, row]));
        for (const id of batchIds) {
          const row = byId.get(id);
          if (row) history.push(toRuntimeMessageView(row));
        }
      }
      const includeReferencedFiles = options?.includeReferencedFiles !== false;
      return {
        anchorFound,
        hasMessages: anchor !== undefined || orderedNodes.length > 0,
        history,
        referencedFileEntryIds: includeReferencedFiles
          ? await this.listReferencedFileEntryIdsWithSqlite(sqlite, sessionId, through, signal)
          : [],
      };
    }, options?.signal);
  }

  async listReferencedFileEntryIds(
    sessionId: string,
    through?: string | null,
    signal?: AbortSignal,
  ) {
    return this.dbService.withRead(
      (sqlite) => this.listReferencedFileEntryIdsWithSqlite(sqlite, sessionId, through, signal),
      signal,
    );
  }

  private async listReferencedFileEntryIdsWithSqlite(
    sqlite: SQLiteDatabase,
    sessionId: string,
    through?: string | null,
    signal?: AbortSignal,
  ) {
    const fileRows = await readSqliteRows<{ fileEntryId: unknown }>(
      sqlite,
      sql`
        WITH path AS MATERIALIZED (${messagePathRowsSql(sessionId, through)})
        SELECT DISTINCT json_extract(${validMessagePartPayload}, '$.fileEntryId') AS "fileEntryId"
        FROM agent_session_message_part AS part INDEXED BY agent_session_message_part_session_type_msg_idx
        JOIN path ON path.id = part.message_id
        CROSS JOIN agent_session_message AS message ON message.id = part.message_id
        WHERE part.session_id = ${sessionId} AND part.type = 'file'
          AND message.session_id = ${sessionId}
      `,
      signal,
    );
    return fileRows
      .flatMap(({ fileEntryId }) => (typeof fileEntryId === 'string' ? [fileEntryId] : []))
      .sort();
  }

  /** Receipts across the history, without materializing its messages. */
  async loadSkillActivations(sessionId: string, through?: string | null) {
    const onPath = sql`message.id IN (${messagePathIdsSql(sessionId, through)})`;
    const skillRows = await this.dbService.withRead((sqlite) =>
      readSqliteRows<{ messageId: string; activation: string }>(
        sqlite,
        sql`
        WITH message_order AS MATERIALIZED (${messageTreeDepthsSql(sessionId)})
        SELECT messageId, activation FROM (
        SELECT message.id AS "messageId", message_order.depth AS depth, part.seq AS partIndex,
               0 AS receiptIndex, json_extract(${validMessagePartPayload}, '$.output.value.activation') AS activation
        FROM agent_session_message AS message
        JOIN message_order ON message_order.id = message.id
        JOIN agent_session_message_part AS part ON part.message_id = message.id
        WHERE message.session_id = ${sessionId} AND message.role = 'assistant' AND ${onPath}
          AND ${settledAssistantStatusSql}
          AND part.session_id = ${sessionId} AND part.type = 'dynamic-tool'
          AND json_extract(${validMessagePartPayload}, '$.toolRef.source') = 'builtin'
          AND json_extract(${validMessagePartPayload}, '$.toolRef.capabilityId') = 'load_skill'
          AND json_extract(${validMessagePartPayload}, '$.state') = 'output-available'
          AND json_extract(${validMessagePartPayload}, '$.output.value.status') = 'ok'
        UNION ALL
        SELECT message.id AS "messageId", message_order.depth AS depth, part.seq AS partIndex,
               receipt.key AS receiptIndex, receipt.value AS activation
        FROM agent_session_message AS message
        JOIN message_order ON message_order.id = message.id
        JOIN agent_session_message_part AS part ON part.message_id = message.id,
             json_each(json_extract(${validMessagePartPayload}, '$.skillSelections')) AS receipt
        WHERE message.session_id = ${sessionId} AND message.role = 'user' AND ${onPath}
          AND part.session_id = ${sessionId} AND part.type = 'text'
        ) ORDER BY depth, messageId, partIndex, receiptIndex
      `,
      ),
    );
    return skillRows.flatMap(({ messageId, activation }) => {
      try {
        const parsed = SkillActivationSchema.safeParse(JSON.parse(activation));
        return parsed.success ? [{ messageId, activation: parsed.data }] : [];
      } catch {
        return [];
      }
    });
  }

  async loadWorkflowLoads(sessionId: string, through?: string | null) {
    const rows = await this.dbService.withRead((sqlite) =>
      readSqliteRows<{ workflowId: unknown }>(
        sqlite,
        sql`
        SELECT json_extract(${validMessagePartPayload}, '$.output.value.workflow_id') AS "workflowId"
        FROM agent_session_message AS message
        JOIN agent_session_message_part AS part ON part.message_id = message.id
        WHERE message.session_id = ${sessionId} AND message.role = 'assistant'
          AND message.id IN (${messagePathIdsSql(sessionId, through)})
          AND ${settledAssistantStatusSql}
          AND part.session_id = ${sessionId} AND part.type = 'dynamic-tool'
          AND json_extract(${validMessagePartPayload}, '$.toolRef.source') = 'builtin'
          AND json_extract(${validMessagePartPayload}, '$.toolRef.capabilityId') = 'load_workflow'
          AND json_extract(${validMessagePartPayload}, '$.state') = 'output-available'
          AND json_extract(${validMessagePartPayload}, '$.output.value.status') = 'ok'
        ORDER BY message.created_at, message.id, part.seq
      `,
      ),
    );
    return rows.flatMap(({ workflowId }) => (typeof workflowId === 'string' ? [workflowId] : []));
  }

  async loadDispatchedDesktopSessions(
    sessionId: string,
    through?: string | null,
  ): Promise<DesktopDispatchSessionRef[]> {
    const rows = await this.dbService.withRead((sqlite) =>
      readSqliteRows<{
        connectionId: unknown;
        sessionId: unknown;
        draftId: unknown;
        operationId: unknown;
      }>(
        sqlite,
        sql`
        SELECT json_extract(${validMessagePartPayload}, '$.output.value.connectionId') AS "connectionId",
          json_extract(${validMessagePartPayload}, '$.output.value.sessionId') AS "sessionId",
          json_extract(${validMessagePartPayload}, '$.output.value.draftId') AS "draftId",
          json_extract(${validMessagePartPayload}, '$.output.value.operationId') AS "operationId"
        FROM agent_session_message AS message
        JOIN agent_session_message_part AS part ON part.message_id = message.id
        WHERE message.session_id = ${sessionId} AND message.role = 'assistant'
          AND message.id IN (${messagePathIdsSql(sessionId, through)})
          AND part.session_id = ${sessionId} AND part.type IN ('dynamic-tool', 'tool-desktop_dispatch_task')
          AND json_extract(${validMessagePartPayload}, '$.toolRef.source') = 'builtin'
          AND json_extract(${validMessagePartPayload}, '$.toolRef.capabilityId') = 'desktop_dispatch_task'
          AND json_extract(${validMessagePartPayload}, '$.state') = 'output-available'
          AND json_type(${validMessagePartPayload}, '$.output.value.connectionId') = 'text'
          AND json_extract(${validMessagePartPayload}, '$.output.value.localSessionId') = ${sessionId}
        ORDER BY message.created_at, message.id, part.seq
      `,
      ),
    );
    const sessions = new Map<string, DesktopDispatchSessionRef>();
    for (const { connectionId, sessionId, draftId, operationId } of rows) {
      if (typeof connectionId !== 'string' || !connectionId.trim()) continue;
      if (typeof sessionId === 'string' && sessionId.trim()) {
        sessions.set(JSON.stringify([connectionId, 'session', sessionId]), {
          connectionId,
          sessionId,
        });
      } else if (
        typeof draftId === 'string' &&
        draftId.trim() &&
        typeof operationId === 'string' &&
        operationId.trim()
      ) {
        sessions.set(JSON.stringify([connectionId, 'draft', draftId, operationId]), {
          connectionId,
          draftId,
          operationId,
        });
      }
    }
    return [...sessions.values()];
  }

  async getLatestContextCheckpoint(
    sessionId: string,
    excludeAssistantMessageId?: string,
    through?: string | null,
    signal?: AbortSignal,
    cursor?: ContextCheckpointCursor,
  ) {
    // Older snapshots tagged only raw mode inside the payload. Filter those
    // hints here so a switch doesn't read every incompatible snapshot into JS.
    // The Runtime still validates the selected candidate.
    let earlier = sql``;
    if (cursor) {
      const {
        beforeAssistantMessageId,
        promptMode,
        nativeSinceUserMessageId,
        rejectedSummaryBoundary,
      } = cursor;
      const matching = sql`COALESCE(
        json_extract(message.context_checkpoint, '$.promptMode'),
        json_extract(message.context_checkpoint, '$.payload.promptMode'),
        'managed'
      ) = ${promptMode}`;
      const boundary = sql`json_extract(message.context_checkpoint, '$.summaryBoundaryUserMessageId')`;
      const eligible = nativeSinceUserMessageId
        ? sql`path.distance < (SELECT distance FROM path WHERE id = ${nativeSinceUserMessageId}) AND ${matching}`
        : sql`${matching} OR (${boundary} IS NOT NULL AND ${boundary} IS NOT ${rejectedSummaryBoundary ?? null})`;
      earlier = sql`
        AND path.distance > (SELECT distance FROM path WHERE id = ${beforeAssistantMessageId})
        AND CASE WHEN json_valid(message.context_checkpoint) THEN ${eligible} ELSE 0 END
      `;
    }
    const [row] = await this.dbService.withRead(
      (sqlite) =>
        readSqliteRows<{ assistantMessageId: string; checkpointJson: string }>(
          sqlite,
          sql`
        WITH path AS MATERIALIZED (${messagePathRowsSql(sessionId, through)})
        SELECT message.id AS "assistantMessageId", message.context_checkpoint AS "checkpointJson"
        FROM path
        JOIN agent_session_message AS message ON message.id = path.id
        WHERE message.session_id = ${sessionId}
          AND message.role = 'assistant'
          AND ${settledAssistantStatusSql}
          AND message.context_checkpoint IS NOT NULL
          ${excludeAssistantMessageId ? sql`AND message.id != ${excludeAssistantMessageId}` : sql``}
          ${earlier}
        ORDER BY path.distance ASC, message.id DESC
        LIMIT 1
      `,
          signal,
        ),
      signal,
    );
    if (!row) {
      return null;
    }

    let checkpoint: unknown = row.checkpointJson;
    try {
      checkpoint = JSON.parse(row.checkpointJson) as unknown;
    } catch {
      // Return the raw value so the Host can classify it and fall back to full history.
    }
    return { assistantMessageId: row.assistantMessageId, checkpoint };
  }

  async hasTextOnlyPrefix(
    sessionId: string,
    firstRetainedUserMessageId: string,
    signal?: AbortSignal,
  ) {
    // Check the actual summarized branch. The retained messages cannot tell us whether
    // a tool, file, or inherited conversation contributed to the summary.
    const [row] = await this.dbService.withRead(
      (sqlite) =>
        readSqliteRows<{ eligible: number }>(
          sqlite,
          sql`
        WITH path AS MATERIALIZED (${messagePathRowsSql(sessionId, firstRetainedUserMessageId)})
        SELECT 1 AS eligible FROM agent_session AS session
        WHERE session.id = ${sessionId} AND session.owner_session_id IS NULL
          AND EXISTS (SELECT 1 FROM path WHERE distance > 0)
          AND NOT EXISTS (
            SELECT 1 FROM path
            JOIN agent_session_message AS message ON message.id = path.id
            LEFT JOIN agent_session_message_part AS part ON part.message_id = message.id
            WHERE path.distance > 0 AND (
              message.session_id != session.id OR message.role NOT IN ('user', 'assistant')
              OR part.type IS NULL OR part.type NOT IN ('text', 'reasoning', 'data-compaction-anchor')
            )
          )
      `,
          signal,
        ),
      signal,
    );
    return row?.eligible === 1;
  }

  async saveContextCheckpoint(
    assistantMessageId: string,
    turnId: string,
    checkpoint: RuntimeContextCheckpoint,
  ) {
    await this.dbService.withWriteTx((tx) =>
      tx
        .update(agentSessionMessageTable)
        .set({ contextCheckpoint: checkpoint })
        .where(
          and(
            eq(agentSessionMessageTable.id, assistantMessageId),
            eq(agentSessionMessageTable.turnId, turnId),
            eq(agentSessionMessageTable.role, 'assistant'),
            notInArray(agentSessionMessageTable.status, [...UNSETTLED_MESSAGE_STATUSES]),
          ),
        ),
    );
  }

  async saveCompletedMessageParts(input: SaveCompletedMessagePartsInput): Promise<void> {
    const { sessionId, messageId, turnId, entries, updatedAt } = input;
    if (entries.length === 0) return;
    await this.dbService.withWriteTx(async (tx) => {
      const message = agentSessionMessageTable;
      const [existing] = await tx
        .select({
          id: message.id,
          sessionId: message.sessionId,
          role: message.role,
          status: message.status,
          turnId: message.turnId,
        })
        .from(message)
        .where(and(eq(message.id, messageId), eq(message.sessionId, sessionId)))
        .limit(1);
      if (
        existing?.role !== 'assistant' ||
        existing.turnId !== turnId ||
        (existing.status !== 'pending' && existing.status !== 'streaming')
      )
        return;

      await writeAgentSessionMessagePartsByIdTx(tx, {
        sessionId: existing.sessionId,
        messageId: existing.id,
        parts: entries.map(({ part }) => part),
        seqs: entries.map(({ seq }) => seq),
        timestampMs: updatedAt,
        replace: false,
        matchLogicalIds: true,
        updateSearchableText: false,
      });
    });
  }

  async finalizeAssistantMessage(input: FinalizeAssistantMessageInput): Promise<AgentMessageView> {
    const { agentId, message } = await this.dbService.withWriteTx(async (tx) => {
      const [existing] = await tx
        .select({
          data: agentSessionMessageTable.data,
          sessionId: agentSessionMessageTable.sessionId,
          stats: agentSessionMessageTable.stats,
          turnId: agentSessionMessageTable.turnId,
        })
        .from(agentSessionMessageTable)
        .where(eq(agentSessionMessageTable.id, input.assistantMessageId))
        .limit(1);
      if (!existing) {
        throw new Error(`Cannot finalize an unknown message: ${input.assistantMessageId}`);
      }
      if (input.turnId !== undefined && existing.turnId !== input.turnId)
        throw new Error('Cannot finalize a replaced execution.');
      const data = { ...existing.data };
      if (input.status === 'success' && data.translations) {
        const text = messageTranslationText(input.parts);
        if (!text || data.translations.sourceHash !== sha256HexOfText(text))
          delete data.translations;
      }
      const [row] = await tx
        .update(agentSessionMessageTable)
        .set({
          status: input.status,
          data,
          stats: finalizeMessageStats(existing.stats, input),
          error: input.error,
          contextCheckpoint:
            input.status === 'success' || input.persistNonSuccessCheckpoint === true
              ? input.contextCheckpoint
              : null,
          ...(input.modelId !== undefined ? { modelId: input.modelId } : {}),
          ...(input.inferenceSnapshot !== undefined
            ? { inferenceSnapshot: input.inferenceSnapshot }
            : {}),
        })
        .where(eq(agentSessionMessageTable.id, input.assistantMessageId))
        .returning(agentMessageViewColumns);
      if (!row) {
        throw new Error(`Cannot finalize an unknown message: ${input.assistantMessageId}`);
      }
      await writeAgentSessionMessagePartsTx(tx, {
        sessionId: existing.sessionId,
        messageId: row.id,
        parts: input.parts,
        timestampMs: row.updatedAt,
      });
      const [session] = await tx
        .update(agentSessionTable)
        .set({
          ...(input.autoModelChoice !== undefined
            ? { autoModelChoice: input.autoModelChoice }
            : {}),
          lastActivityAt: sql`max(
            ${agentSessionTable.lastActivityAt},
            ${input.runtimeStats.runtimeTiming.completedAt}
          )`,
          updatedAt: monotonicUpdateTimestamp(agentSessionTable.updatedAt),
        })
        .where(eq(agentSessionTable.id, existing.sessionId))
        .returning({ agentId: agentSessionTable.agentId });
      return {
        agentId: session?.agentId,
        message: toRuntimeMessageView({ ...row, parts: input.parts }),
      };
    });
    publishDataApiChanges([
      '/agent-sessions',
      `/agent-sessions/${message.sessionId}`,
      ...(agentId ? [`/agents/${agentId}/sessions`] : []),
    ]);
    return message;
  }

  async getSessionAutoModelChoice(sessionId: string): Promise<CloudAutoModelStickyChoice | null> {
    const [row] = await this.dbService.withRead((sqlite) =>
      readSqliteRows<{ autoModelChoice: string | null }>(
        sqlite,
        sql`SELECT ${agentSessionTable.autoModelChoice} AS "autoModelChoice" FROM ${agentSessionTable} WHERE ${eq(agentSessionTable.id, sessionId)} LIMIT 1`,
      ),
    );
    if (!row?.autoModelChoice) return null;
    try {
      const parsed = JSON.parse(row.autoModelChoice) as Partial<CloudAutoModelStickyChoice>;
      if (
        typeof parsed?.identityKey === 'string' &&
        typeof parsed?.modelId === 'string' &&
        typeof parsed?.version === 'string'
      ) {
        return {
          identityKey: parsed.identityKey,
          modelId: parsed.modelId,
          version: parsed.version,
        };
      }
      return null;
    } catch {
      return null;
    }
  }
}

function toRuntimeMessageView(row: AgentMessageViewRow): AgentMessageView {
  try {
    return toAgentMessageView(row);
  } catch (error) {
    if (!(error instanceof ZodError)) throw error;
    throw new RuntimeCorruptLaneError('Stored agent message failed schema validation.', {
      cause: error,
    });
  }
}

/**
 * Reissues one source turn id per fork, keeping a submission's user/assistant
 * pair correlated while leaving no id shared with the source Session.
 */
function reissueTurnId(reissued: Map<string, string>, turnId: string | null): string | null {
  if (turnId === null) {
    return null;
  }

  const existing = reissued.get(turnId);
  if (existing !== undefined) {
    return existing;
  }

  const next = createOrderedUuid();
  reissued.set(turnId, next);
  return next;
}

/**
 * Checkpoint summaries cover everything up to their anchor turn, and the store cannot read inside
 * the opaque payload. Any checkpoint whose anchor does not sit strictly before the turn starting at
 * `firstRow` may have absorbed it, so it is dropped rather than replayed. An anchor that no longer
 * resolves fails the same test and is cleared with them.
 */
async function clearCheckpointsFrom(
  tx: Database,
  sessionId: string,
  firstRow: { createdAt: number; id: string },
) {
  const order = messageTreeOrder(tx, sessionId);
  await tx
    .with(order)
    .update(agentSessionMessageTable)
    .set({ contextCheckpoint: null })
    .where(
      and(
        eq(agentSessionMessageTable.sessionId, sessionId),
        isNotNull(agentSessionMessageTable.contextCheckpoint),
        sql`NOT EXISTS (
          SELECT 1 FROM agent_session_message AS anchor
          JOIN message_order ON message_order.message_order_id = anchor.id
          WHERE anchor.session_id = ${sessionId}
            AND anchor.turn_id = json_extract(${agentSessionMessageTable.contextCheckpoint}, '$.anchorTurnId')
            AND message_order.message_order_depth < (SELECT message_order_depth FROM message_order WHERE message_order_id = ${firstRow.id}))`,
      ),
    );
}

/** Sync and reservation share the write queue, so a prepared model must still be allowed here. */
async function assertReservationModelsAllowed(
  tx: Database,
  input: Pick<ReserveSubmissionInput, 'sessionId' | 'modelId' | 'additionalReplies'> &
    Pick<Partial<ReserveInitialSubmissionInput>, 'agentId' | 'sessionModelId'>,
): Promise<void> {
  const owner = input.agentId
    ? eq(agentTable.id, input.agentId)
    : inArray(
        agentTable.id,
        tx
          .select({ id: agentSessionTable.agentId })
          .from(agentSessionTable)
          .where(
            and(eq(agentSessionTable.id, input.sessionId), isNull(agentSessionTable.deletedAt)),
          ),
      );
  const [agent] = await tx
    .select({
      managedRemoteId: agentTable.managedRemoteId,
      allowedModelIds: agentTable.allowedModelIds,
    })
    .from(agentTable)
    .where(and(owner, isNull(agentTable.deletedAt)))
    .limit(1);
  if (!agent) {
    throw new AgentProtocolError({
      code: 'AGENT_NOT_FOUND',
      message: 'The Agent no longer exists.',
      retryable: false,
    });
  }
  const { allowedModelIds } = agentRowPolicy(agent);
  if (allowedModelIds === null) return;
  const models = [
    input.sessionModelId,
    input.modelId,
    ...(input.additionalReplies ?? []).map(({ modelId }) => modelId),
  ];
  const withdrawn = models.find((modelId) => modelId && !allowedModelIds.includes(modelId));
  if (withdrawn) {
    throw new AgentProtocolError({
      code: 'CAPABILITY_UNSUPPORTED',
      message: `Model is not in the Agent's allowed pool: ${withdrawn}`,
      retryable: false,
    });
  }
}

async function insertSubmission(
  tx: Database,
  input: ReserveSubmissionInput,
): Promise<ReserveSubmissionResult & { reservedAt: number }> {
  const turnId = createOrderedUuid();
  const answers = [input, ...(input.additionalReplies ?? [])];
  const positions = await advanceAgentSessionPositionTx(tx, input.sessionId, 1 + answers.length);
  const [userRow] = await tx
    .insert(agentSessionMessageTable)
    .values({
      id: input.userMessageId,
      sessionId: input.sessionId,
      parentId: input.parentMessageId ?? null,
      pos: positions[0]!,
      turnId,
      role: 'user',
      status: 'success',
      data: {},
      searchableText: toSearchableText(input.userParts),
    })
    .returning(agentMessageViewColumns);
  await writeAgentSessionMessagePartsTx(tx, {
    sessionId: input.sessionId,
    messageId: userRow.id,
    parts: input.userParts,
    timestampMs: userRow.createdAt,
    updateSearchableText: false,
  });
  let siblingsGroupId = 0;
  if (answers.length > 1) {
    const [group] = await tx
      .select({
        next: sql<number>`coalesce(max(${agentSessionMessageTable.siblingsGroupId}), 0) + 1`,
      })
      .from(agentSessionMessageTable)
      .where(eq(agentSessionMessageTable.sessionId, input.sessionId));
    siblingsGroupId = group?.next ?? 1;
  }
  const assistantRows = [];
  // One insert per answer keeps their creation order equal to the requested order.
  for (const [index, answer] of answers.entries()) {
    const [row] = await tx
      .insert(agentSessionMessageTable)
      .values({
        id: answer.assistantMessageId,
        sessionId: input.sessionId,
        parentId: userRow.id,
        pos: positions[index + 1]!,
        replyId: userRow.id,
        siblingsGroupId,
        turnId,
        role: 'assistant',
        status: 'pending',
        data: {},
        modelId: answer.modelId,
        inferenceSnapshot: answer.inferenceSnapshot,
      })
      .returning(agentMessageViewColumns);
    assistantRows.push(row);
  }
  const [assistantRow, ...additionalRows] = assistantRows;
  return {
    reservedAt: assistantRow.createdAt,
    turnId,
    userMessage: toAgentMessageView({ ...userRow, parts: input.userParts }),
    assistantMessage: toAgentMessageView({ ...assistantRow, parts: [] }),
    additionalAssistantMessages: additionalRows.map((row) =>
      toAgentMessageView({ ...row, parts: [] }),
    ),
  };
}

/**
 * Deletes one turn's rows after moving the questions below its answers to the
 * turn's own parent, so the FK cascade removes nothing else. A selected leaf
 * inside the removed rows moves to the newest surviving leaf below that parent.
 */
async function removeTurnRows(
  tx: Database,
  sessionId: string,
  rows: readonly { id: string; parentId: string | null; role: string }[],
) {
  const ids = rows.map((row) => row.id);
  const removed = new Set(ids);
  const parentId = (rows.find((row) => row.role === 'user') ?? rows[0])?.parentId ?? null;
  await tx
    .update(agentSessionMessageTable)
    .set({ parentId })
    .where(
      and(
        eq(agentSessionMessageTable.sessionId, sessionId),
        inArray(agentSessionMessageTable.parentId, ids),
        notInArray(agentSessionMessageTable.id, ids),
      ),
    );
  const [session] = await tx
    .select({ activeNodeId: agentSessionTable.activeNodeId })
    .from(agentSessionTable)
    .where(eq(agentSessionTable.id, sessionId))
    .limit(1);
  await tx
    .delete(agentSessionMessageTable)
    .where(
      and(
        eq(agentSessionMessageTable.sessionId, sessionId),
        inArray(agentSessionMessageTable.id, ids),
      ),
    );
  if (session?.activeNodeId && !removed.has(session.activeNodeId)) return;
  const [leaf] = await tx.all<{ id: string }>(
    parentId ? newestLeafIdSql(sessionId, parentId) : sessionNewestLeafIdSql(sessionId),
  );
  await tx
    .update(agentSessionTable)
    .set({
      activeNodeId: leaf?.id ?? null,
      updatedAt: monotonicUpdateTimestamp(agentSessionTable.updatedAt),
    })
    .where(eq(agentSessionTable.id, sessionId));
}

function parseDelegationRecord(raw: string | null) {
  if (!raw) return undefined;
  try {
    const parsed = SubagentDelegationSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}
