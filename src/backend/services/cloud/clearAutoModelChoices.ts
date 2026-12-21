import { inArray, isNotNull, sql } from 'drizzle-orm';

import type { Database } from '@/backend/data/db/DbService';
import { agentSessionTable } from '@/backend/data/db/schemas';

/**
 * Deletes persisted Auto model stickiness rows for a base identity key (including any
 * legacy `#w*` withdrawal-epoch suffixed entries) without bumping `agent_session.updatedAt`.
 */
export async function clearAutoModelChoicesForIdentity(
  tx: Database,
  identityKey: string,
  assertWritable?: () => void,
): Promise<number> {
  assertWritable?.();
  const rows = await tx
    .select({
      id: agentSessionTable.id,
      autoModelChoice: agentSessionTable.autoModelChoice,
    })
    .from(agentSessionTable)
    .where(isNotNull(agentSessionTable.autoModelChoice));
  const prefix = `${identityKey}#`;
  const matchingIds = rows
    .filter((row) => {
      const stored = row.autoModelChoice?.identityKey;
      return stored === identityKey || stored?.startsWith(prefix) === true;
    })
    .map((row) => row.id);
  if (matchingIds.length === 0) return 0;
  assertWritable?.();
  await tx
    .update(agentSessionTable)
    .set({
      autoModelChoice: null,
      updatedAt: sql`${agentSessionTable.updatedAt}`,
    })
    .where(inArray(agentSessionTable.id, matchingIds));
  return matchingIds.length;
}
