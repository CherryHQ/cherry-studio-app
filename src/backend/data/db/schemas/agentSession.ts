import { sql } from 'drizzle-orm';
import { type AnySQLiteColumn, index, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';

import type { CloudAutoModelStickyChoice } from '@/shared/contracts/cloud';

import { createUpdateDeleteTimestamps, uuidPrimaryKeyOrdered } from './_columnHelpers';
import { agentTable } from './agent';
import { fileFolderTable } from './fileLibrary';
import { userModelTable } from './userModel';

/**
 * Agent Session table - one long-lived conversation whose messages form a tree
 * (docs/references/agent/agent-persistence.md).
 *
 * An optional folder binding provides a shared file workspace without a shell
 * environment. The Host owns the local Runtime binding. User deletion moves a
 * Session to the 30-day trash (`deletedAt`), optionally grouped under its
 * deleted Agent (`trashedWith`); permanent deletion cascades its messages. List
 * ordering is recency (`lastActivityAt`), so there is no order key.
 */
export const agentSessionTable = sqliteTable(
  'agent_session',
  {
    id: uuidPrimaryKeyOrdered(),
    // RESTRICT: agents soft-delete first; hard cleanup requires no Sessions.
    agentId: text()
      .notNull()
      .references(() => agentTable.id, { onDelete: 'restrict' }),
    /** Per-session model override; null follows the Agent's default. */
    model: text().references(() => userModelTable.id, { onDelete: 'set null' }),
    /** Backend-owned stickiness record for Cherry Cloud Auto routing. */
    autoModelChoice: text({ mode: 'json' }).$type<CloudAutoModelStickyChoice | null>(),
    name: text().notNull().default(''),
    workspaceFolderId: text().references(() => fileFolderTable.id, { onDelete: 'set null' }),
    // Whether the name was manually edited by user
    isNameManuallyEdited: integer({ mode: 'boolean' }).notNull().default(false),
    /** Invalidates disposable execution history in the same transaction as transcript edits. */
    runtimeRevision: integer().notNull().default(0),
    // Dedicated conversation activity time: advances to reservation time or
    // terminal stats.runtimeTiming.completedAt, and is inherited by history forks.
    // Administrative mutations such as renames and forks must not stamp "now".
    lastActivityAt: integer()
      .notNull()
      .$defaultFn(() => Date.now()),
    ...createUpdateDeleteTimestamps,
    /** Owning Agent id when trashed together with its Agent; NULL when trashed independently. */
    trashedWith: text(),
    // Private conversations live until their parent session is deleted.
    ownerSessionId: text().references((): AnySQLiteColumn => agentSessionTable.id, {
      onDelete: 'cascade',
    }),
    spawnToolCallId: text(),
    // Fork provenance (agent-protocol.md "Branching" rule 2). SET NULL, not
    // CASCADE: deleting the source must drop the lineage claim, never the
    // forked Session.
    forkedFromSessionId: text().references((): AnySQLiteColumn => agentSessionTable.id, {
      onDelete: 'set null',
    }),
    // Id of the copied message inside this Session that closes the inherited
    // prefix. Application-owned rather than a cross-table FK to avoid a
    // circular Session ↔ Message schema dependency; fork/delete transactions
    // maintain it together with forkedFromSessionId.
    forkBoundaryMessageId: text(),
    // Selected leaf of the message tree (Desktop's topic.activeNodeId). Display
    // and model history walk parentId upward from it. Application-owned, like
    // forkBoundaryMessageId; NULL only for a Session without messages.
    activeNodeId: text(),
    /** Highest message position allocated in this session, including deleted positions. */
    lastPos: integer('last_pos').notNull().default(0),
    /** Fork family membership and root-only recency, maintained by migration 0020 triggers. */
    rootSessionId: text('root_session_id'),
    familyLastActivityAt: integer('family_last_activity_at').notNull().default(0),
  },
  (t) => [
    index('agent_session_owner_idx')
      .on(t.ownerSessionId)
      .where(sql`${t.ownerSessionId} IS NOT NULL`),
    index('agent_session_agent_id_idx').on(t.agentId),
    index('agent_session_last_activity_at_idx').on(t.lastActivityAt),
    // Mobile loads one expanded sibling list at a time in stable creation order.
    index('agent_session_forked_from_created_id_idx').on(t.forkedFromSessionId, t.createdAt, t.id),
    index('agent_session_root_agent_family_activity_idx')
      .on(t.agentId, t.familyLastActivityAt, t.id)
      .where(sql`${t.forkedFromSessionId} IS NULL AND ${t.deletedAt} IS NULL`),
    index('agent_session_root_family_activity_idx')
      .on(t.familyLastActivityAt, t.id)
      .where(sql`${t.forkedFromSessionId} IS NULL AND ${t.deletedAt} IS NULL`),
    index('agent_session_root_session_activity_idx')
      .on(t.rootSessionId, t.lastActivityAt)
      .where(sql`${t.deletedAt} IS NULL`),
    index('agent_session_deleted_at_idx').on(t.deletedAt),
    index('agent_session_trashed_with_idx').on(t.trashedWith),
  ],
);

export type AgentSessionRow = typeof agentSessionTable.$inferSelect;
export type InsertAgentSessionRow = typeof agentSessionTable.$inferInsert;
