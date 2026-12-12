import { index, integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';

import { agentSessionTable } from './agentSession';
import { agentSessionMessageTable } from './agentSessionMessage';

// The task allocates its private session ID before a queue slot is available.
export const agentSubagentTable = sqliteTable(
  'agent_subagent',
  {
    id: text().primaryKey().notNull(),
    parentId: text()
      .notNull()
      .references(() => agentSessionTable.id, { onDelete: 'cascade' }),
    originId: text()
      .notNull()
      .references(() => agentSessionMessageTable.id, { onDelete: 'cascade' }),
    callId: text().notNull(),
    createdAt: integer().notNull(),
    pending: integer({ mode: 'boolean' }).notNull(),
    data: text().notNull(),
  },
  (t) => [
    uniqueIndex('agent_subagent_origin_call_idx').on(t.originId, t.callId),
    index('agent_subagent_parent_idx').on(t.parentId, t.createdAt),
    index('agent_subagent_pending_idx').on(t.pending, t.createdAt),
  ],
);
