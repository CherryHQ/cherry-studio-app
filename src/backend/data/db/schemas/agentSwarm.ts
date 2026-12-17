import { sql } from 'drizzle-orm';
import { index, integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';

import type {
  SwarmArtifactRef,
  SwarmBoardMarker,
  SwarmMember,
  SwarmPendingDecision,
  SwarmRunStatus,
  SwarmTemplateId,
} from '@/shared/swarm';

import { uuidPrimaryKeyOrdered } from './_columnHelpers';
import { agentSessionTable } from './agentSession';

/**
 * Durable multi-agent Swarm runs bound to a parent conversation Session
 * (docs/references/agent/agent-swarm.md).
 *
 * Deleting the parent Session cascades to its Swarms and their ordered board
 * messages. Named workers still execute on private child `agent_session` rows
 * managed by `SubagentCoordinator`.
 */
export const agentSwarmTable = sqliteTable(
  'agent_swarm',
  {
    id: uuidPrimaryKeyOrdered(),
    parentSessionId: text()
      .notNull()
      .references(() => agentSessionTable.id, { onDelete: 'cascade' }),
    originMessageId: text(),
    title: text().notNull(),
    goal: text().notNull(),
    templateId: text().$type<SwarmTemplateId>(),
    status: text().$type<SwarmRunStatus>().notNull().default('active'),
    coordinatorModelId: text(),
    maxBoardHistory: integer().notNull().default(200),
    nextSeq: integer().notNull().default(1),
    members: text({ mode: 'json' })
      .$type<SwarmMember[]>()
      .notNull()
      .default(sql`'[]'`),
    artifacts: text({ mode: 'json' })
      .$type<SwarmArtifactRef[]>()
      .notNull()
      .default(sql`'[]'`),
    pendingDecisions: text({ mode: 'json' })
      .$type<SwarmPendingDecision[]>()
      .notNull()
      .default(sql`'[]'`),
    summary: text(),
    createdAt: integer().notNull(),
    updatedAt: integer().notNull(),
    endedAt: integer(),
  },
  (t) => [
    index('agent_swarm_parent_session_updated_idx').on(t.parentSessionId, t.updatedAt),
    index('agent_swarm_status_idx').on(t.status),
  ],
);

export type AgentSwarmRow = typeof agentSwarmTable.$inferSelect;
export type InsertAgentSwarmRow = typeof agentSwarmTable.$inferInsert;

/**
 * Ordered public message board entries for a Swarm run.
 * `(swarm_id, seq)` is strictly monotonic; bounded history trimming deletes
 * oldest rows while preserving `agent_swarm.next_seq`.
 */
export const agentSwarmMessageTable = sqliteTable(
  'agent_swarm_message',
  {
    id: uuidPrimaryKeyOrdered(),
    swarmId: text()
      .notNull()
      .references(() => agentSwarmTable.id, { onDelete: 'cascade' }),
    seq: integer().notNull(),
    author: text().notNull(),
    text: text().notNull(),
    mentions: text({ mode: 'json' })
      .$type<string[]>()
      .notNull()
      .default(sql`'[]'`),
    isBroadcast: integer({ mode: 'boolean' }).notNull().default(false),
    markers: text({ mode: 'json' })
      .$type<SwarmBoardMarker[]>()
      .notNull()
      .default(sql`'[]'`),
    artifacts: text({ mode: 'json' })
      .$type<SwarmArtifactRef[]>()
      .notNull()
      .default(sql`'[]'`),
    createdAt: integer().notNull(),
  },
  (t) => [uniqueIndex('agent_swarm_message_swarm_seq_unique').on(t.swarmId, t.seq)],
);

export type AgentSwarmMessageRow = typeof agentSwarmMessageTable.$inferSelect;
export type InsertAgentSwarmMessageRow = typeof agentSwarmMessageTable.$inferInsert;
