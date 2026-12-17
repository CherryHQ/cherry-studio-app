import { and, asc, desc, eq, inArray, lt } from 'drizzle-orm';

import type { DbService } from '@/backend/data/db/DbService';
import {
  type AgentSwarmMessageRow,
  type AgentSwarmRow,
  agentSwarmMessageTable,
  agentSwarmTable,
  createOrderedUuid,
} from '@/backend/data/db/schemas';
import type { SwarmBoardMessage, SwarmRun } from '@/shared/swarm';

import type { SwarmStore, SwarmWorkerContextMatch } from './SwarmStore';

function toBoardMessage(row: AgentSwarmMessageRow): SwarmBoardMessage {
  return {
    seq: row.seq,
    swarmId: row.swarmId,
    author: row.author,
    text: row.text,
    mentions: row.mentions ?? [],
    isBroadcast: row.isBroadcast,
    markers: row.markers ?? [],
    artifacts: row.artifacts ?? [],
    createdAt: row.createdAt,
  };
}

function toSwarmRun(row: AgentSwarmRow, messages: readonly AgentSwarmMessageRow[]): SwarmRun {
  return {
    id: row.id,
    parentSessionId: row.parentSessionId,
    ...(row.originMessageId ? { originMessageId: row.originMessageId } : {}),
    title: row.title,
    goal: row.goal,
    ...(row.templateId ? { templateId: row.templateId } : {}),
    status: row.status,
    ...(row.coordinatorModelId ? { coordinatorModelId: row.coordinatorModelId } : {}),
    maxBoardHistory: row.maxBoardHistory,
    nextSeq: row.nextSeq,
    members: row.members ?? [],
    board: messages.map(toBoardMessage),
    artifacts: row.artifacts ?? [],
    pendingDecisions: row.pendingDecisions ?? [],
    ...(row.summary ? { summary: row.summary } : {}),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    ...(row.endedAt !== null ? { endedAt: row.endedAt } : {}),
  };
}

export class SqliteSwarmStore implements SwarmStore {
  constructor(private readonly dbService: DbService) {}

  async get(swarmId: string): Promise<SwarmRun | null> {
    return this.dbService.withReadDb(async (db) => {
      const [row] = await db
        .select()
        .from(agentSwarmTable)
        .where(eq(agentSwarmTable.id, swarmId))
        .limit(1);
      if (!row) return null;
      const messages = await db
        .select()
        .from(agentSwarmMessageTable)
        .where(eq(agentSwarmMessageTable.swarmId, swarmId))
        .orderBy(asc(agentSwarmMessageTable.seq));
      return toSwarmRun(row, messages);
    });
  }

  async listBySession(parentSessionId: string): Promise<SwarmRun[]> {
    return this.dbService.withReadDb(async (db) => {
      const rows = await db
        .select()
        .from(agentSwarmTable)
        .where(eq(agentSwarmTable.parentSessionId, parentSessionId))
        .orderBy(desc(agentSwarmTable.updatedAt), desc(agentSwarmTable.createdAt));
      if (rows.length === 0) return [];
      const ids = rows.map((row) => row.id);
      const messageRows = await db
        .select()
        .from(agentSwarmMessageTable)
        .where(inArray(agentSwarmMessageTable.swarmId, ids))
        .orderBy(asc(agentSwarmMessageTable.seq));
      const grouped = new Map<string, AgentSwarmMessageRow[]>();
      for (const message of messageRows) {
        const list = grouped.get(message.swarmId);
        if (list) list.push(message);
        else grouped.set(message.swarmId, [message]);
      }
      return rows.map((row) => toSwarmRun(row, grouped.get(row.id) ?? []));
    });
  }

  async listActive(): Promise<SwarmRun[]> {
    return this.dbService.withReadDb(async (db) => {
      const rows = await db
        .select()
        .from(agentSwarmTable)
        .where(eq(agentSwarmTable.status, 'active'))
        .orderBy(desc(agentSwarmTable.updatedAt));
      if (rows.length === 0) return [];
      const ids = rows.map((row) => row.id);
      const messageRows = await db
        .select()
        .from(agentSwarmMessageTable)
        .where(inArray(agentSwarmMessageTable.swarmId, ids))
        .orderBy(asc(agentSwarmMessageTable.seq));
      const grouped = new Map<string, AgentSwarmMessageRow[]>();
      for (const message of messageRows) {
        const list = grouped.get(message.swarmId);
        if (list) list.push(message);
        else grouped.set(message.swarmId, [message]);
      }
      return rows.map((row) => toSwarmRun(row, grouped.get(row.id) ?? []));
    });
  }

  async findWorkerContext(workerSessionId: string): Promise<SwarmWorkerContextMatch | null> {
    return this.dbService.withReadDb(async (db) => {
      const rows = await db
        .select({
          id: agentSwarmTable.id,
          parentSessionId: agentSwarmTable.parentSessionId,
          members: agentSwarmTable.members,
        })
        .from(agentSwarmTable)
        .where(eq(agentSwarmTable.status, 'active'));
      for (const row of rows) {
        const member = (row.members ?? []).find(
          (item) => item.subagentSessionId === workerSessionId,
        );
        if (member) {
          return {
            swarmId: row.id,
            parentSessionId: row.parentSessionId,
            memberName: member.name,
          };
        }
      }
      return null;
    });
  }

  async saveRun(run: SwarmRun, newMessages: readonly SwarmBoardMessage[] = []): Promise<void> {
    await this.dbService.withWriteTx(async (tx) => {
      const rowValues = {
        id: run.id,
        parentSessionId: run.parentSessionId,
        originMessageId: run.originMessageId ?? null,
        title: run.title,
        goal: run.goal,
        templateId: run.templateId ?? null,
        status: run.status,
        coordinatorModelId: run.coordinatorModelId ?? null,
        maxBoardHistory: run.maxBoardHistory,
        nextSeq: run.nextSeq,
        members: [...run.members],
        artifacts: [...run.artifacts],
        pendingDecisions: [...run.pendingDecisions],
        summary: run.summary ?? null,
        createdAt: run.createdAt,
        updatedAt: run.updatedAt,
        endedAt: run.endedAt ?? null,
      };

      await tx
        .insert(agentSwarmTable)
        .values(rowValues)
        .onConflictDoUpdate({
          target: agentSwarmTable.id,
          set: {
            title: rowValues.title,
            goal: rowValues.goal,
            templateId: rowValues.templateId,
            status: rowValues.status,
            coordinatorModelId: rowValues.coordinatorModelId,
            maxBoardHistory: rowValues.maxBoardHistory,
            nextSeq: rowValues.nextSeq,
            members: rowValues.members,
            artifacts: rowValues.artifacts,
            pendingDecisions: rowValues.pendingDecisions,
            summary: rowValues.summary,
            updatedAt: rowValues.updatedAt,
            endedAt: rowValues.endedAt,
          },
        });

      if (newMessages.length > 0) {
        await tx
          .insert(agentSwarmMessageTable)
          .values(
            newMessages.map((message) => ({
              id: createOrderedUuid(),
              swarmId: run.id,
              seq: message.seq,
              author: message.author,
              text: message.text,
              mentions: [...message.mentions],
              isBroadcast: message.isBroadcast,
              markers: [...message.markers],
              artifacts: [...message.artifacts],
              createdAt: message.createdAt,
            })),
          )
          .onConflictDoNothing({
            target: [agentSwarmMessageTable.swarmId, agentSwarmMessageTable.seq],
          });
      }

      const minRetainedSeq = run.board[0]?.seq;
      if (minRetainedSeq !== undefined && minRetainedSeq > 1) {
        await tx
          .delete(agentSwarmMessageTable)
          .where(
            and(
              eq(agentSwarmMessageTable.swarmId, run.id),
              lt(agentSwarmMessageTable.seq, minRetainedSeq),
            ),
          );
      }
    });
  }
}
