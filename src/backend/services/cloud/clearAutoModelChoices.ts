import { sql } from 'drizzle-orm';

import type { Database } from '@/backend/data/db/DbService';
import { agentSessionTable } from '@/backend/data/db/schemas';

/**
 * Clears persisted Auto model choices for an identity key without bumping
 * `agent_session.updatedAt`.
 */
export async function clearAutoModelChoicesForIdentity(
  tx: Database,
  identityKey: string,
  assertWritable?: () => void,
): Promise<void> {
  assertWritable?.();
  await tx
    .update(agentSessionTable)
    .set({
      autoModelChoice: null,
      updatedAt: sql`${agentSessionTable.updatedAt}`,
    })
    .where(
      sql`json_extract(${agentSessionTable.autoModelChoice}, '$.identityKey') = ${identityKey}`,
    );
}
