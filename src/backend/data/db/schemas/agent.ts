import { index, integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';

import {
  DEFAULT_AGENT_MODE,
  DEFAULT_AGENT_TOOL_APPROVAL_MODE,
  type AgentMode,
  type AgentToolApprovalMode,
} from '@/shared/data/types/agent';

import {
  createUpdateDeleteTimestamps,
  orderKeyColumns,
  orderKeyIndex,
  uuidPrimaryKey,
} from './_columnHelpers';
import { userModelTable } from './userModel';

/**
 * Agent table - stores user-configured Agent definitions
 * (docs/references/agent/agent-persistence.md).
 *
 * Per-Agent MCP availability is normalized in `agent_tool_binding`; the broad
 * interactive approval preference lives on this row. Agent CRUD never rewrites
 * the binding relation. The fixed built-in Runtime catalog is Host-owned and is
 * not stored on this row. Skill references remain deferred.
 * Sessions reference agents via FK (ON DELETE RESTRICT); agents soft-delete
 * first, so live Sessions never orphan.
 */
export const agentTable = sqliteTable(
  'agent',
  {
    id: uuidPrimaryKey(),
    name: text().notNull(),
    // Server-owned for managed Agents; local Agents migrate their persona to SOUL.md.
    instructions: text().notNull().default(''),
    // NULL uses Desktop's legacy SOUL-content check; false explicitly requests onboarding.
    bootstrapCompleted: integer({ mode: 'boolean' }),
    sharedMemoryEnabled: integer({ mode: 'boolean' }).notNull().default(true),
    mode: text({ enum: ['standard', 'minimal'] })
      .$type<AgentMode>()
      .notNull()
      .default(DEFAULT_AGENT_MODE),
    // Emoji, bundled avatar key, or file reference (agent-avatar-file:{agentId}.{uuid}.webp).
    // NULL renders the default avatar. Never an absolute file:// path.
    avatar: text(),
    // Default model: FK to user_model(id) — UniqueModelId "providerId::modelId"
    // Legitimately nullable: NULL = "no model selected yet"
    model: text().references(() => userModelTable.id, { onDelete: 'set null' }),
    // Per-Agent interactive approval preference. This does not enable tools.
    toolApprovalMode: text({ enum: ['default', 'auto'] })
      .$type<AgentToolApprovalMode>()
      .notNull()
      .default(DEFAULT_AGENT_TOOL_APPROVAL_MODE),
    // Retired capability switches. Keep stored values for schema compatibility;
    // current readers ignore them and tool discovery uses per-turn system gates.
    disabledCapabilities: text({ mode: 'json' }).$type<string[]>().notNull().default([]),
    // Enterprise remote id when the enterprise server owns this definition; NULL for user data.
    managedRemoteId: text(),
    // Enterprise default model and model pool, as the desktop names them; NULL for user data.
    defaultModelId: text(),
    allowedModelIds: text({ mode: 'json' }).$type<string[]>(),
    ...orderKeyColumns,
    ...createUpdateDeleteTimestamps,
  },
  (t) => [
    index('agent_created_at_idx').on(t.createdAt),
    orderKeyIndex('agent')(t),
    uniqueIndex('agent_managed_remote_id_idx').on(t.managedRemoteId),
  ],
);

export type AgentRow = typeof agentTable.$inferSelect;
export type InsertAgentRow = typeof agentTable.$inferInsert;
