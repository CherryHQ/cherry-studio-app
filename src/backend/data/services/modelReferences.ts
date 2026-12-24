import { inArray, type SQLWrapper } from 'drizzle-orm';

import type { Database } from '@/backend/data/db/DbService';
import { agentSessionTable, agentTable, monotonicUpdateTimestamp } from '@/backend/data/db/schemas';

// Capture exactly the rows affected before ON DELETE SET NULL clears their model IDs.
// The caller publishes these paths only after its transaction commits.
export async function touchModelReferences(tx: Database, ids: readonly string[] | SQLWrapper) {
  const sessions = await tx
    .update(agentSessionTable)
    .set({ updatedAt: monotonicUpdateTimestamp(agentSessionTable.updatedAt) })
    .where(inArray(agentSessionTable.model, ids))
    .returning({ id: agentSessionTable.id });
  const agents = await tx
    .update(agentTable)
    .set({ updatedAt: monotonicUpdateTimestamp(agentTable.updatedAt) })
    .where(inArray(agentTable.model, ids))
    .returning({ id: agentTable.id });
  return [
    ...agents.map(({ id }) => `/agents/${id}`),
    ...(sessions.length ? ['/agent-sessions'] : []),
    ...sessions.map(({ id }) => `/agent-sessions/${id}`),
  ];
}
