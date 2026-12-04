import { and, asc, eq, isNull } from 'drizzle-orm';

import { publishDataApiChanges } from '@/backend/data/dataApiChanges';
import type { DbService } from '@/backend/data/db/DbService';
import {
  agentTable,
  DEFAULT_PREFERENCE_SCOPE,
  monotonicUpdateTimestamp,
  preferenceTable,
  userModelTable,
  userProviderTable,
} from '@/backend/data/db/schemas';
import type { PreferenceService } from '@/backend/data/PreferenceService';
import { CLOUD_PROVIDER_ID } from '@/shared/contracts/cloud';
import { isEnterpriseProfile } from '@/shared/data/activeProfile';
import { createUniqueModelId } from '@/shared/data/types/model';

export type AdoptCloudDefaultModelDependencies = {
  db: DbService;
  preference: PreferenceService;
};

class AdoptionConflictError extends Error {}

function hasConfiguredModelId(value: unknown): boolean {
  return typeof value === 'string' && value.trim().length > 0;
}

/**
 * Adopts the catalog's default Cloud model into `agent.default_model_id` and the initial
 * seeded Agent after sign-in whenever both have no model selected.
 */
export async function adoptCloudDefaultModel(
  { db, preference }: AdoptCloudDefaultModelDependencies,
  modelId: string,
  assertCurrent: () => void,
): Promise<boolean> {
  assertCurrent();
  if (isEnterpriseProfile()) return false;
  if (hasConfiguredModelId(preference.readCached('agent.default_model_id'))) return false;

  const uniqueModelId = createUniqueModelId(CLOUD_PROVIDER_ID, modelId);
  let outcome: { agentId: string; publishPreference: () => void } | null;
  try {
    outcome = await db.withWriteTx(async (tx) => {
      assertCurrent();

      const [cloudProvider] = await tx
        .select({ isEnabled: userProviderTable.isEnabled })
        .from(userProviderTable)
        .where(eq(userProviderTable.providerId, CLOUD_PROVIDER_ID))
        .limit(1);
      if (!cloudProvider?.isEnabled) return null;

      const [cloudModel] = await tx
        .select({
          id: userModelTable.id,
          isEnabled: userModelTable.isEnabled,
          isHidden: userModelTable.isHidden,
        })
        .from(userModelTable)
        .where(eq(userModelTable.id, uniqueModelId))
        .limit(1);
      if (!cloudModel?.isEnabled || cloudModel.isHidden) return null;

      const [storedDefault] = await tx
        .select({ value: preferenceTable.value })
        .from(preferenceTable)
        .where(
          and(
            eq(preferenceTable.scope, DEFAULT_PREFERENCE_SCOPE),
            eq(preferenceTable.key, 'agent.default_model_id'),
          ),
        )
        .limit(1);
      if (hasConfiguredModelId(storedDefault?.value)) return null;

      const [initialAgent] = await tx
        .select({
          id: agentTable.id,
          model: agentTable.model,
          deletedAt: agentTable.deletedAt,
        })
        .from(agentTable)
        .where(isNull(agentTable.managedRemoteId))
        .orderBy(asc(agentTable.createdAt), asc(agentTable.id))
        .limit(1);
      if (
        !initialAgent ||
        initialAgent.deletedAt !== null ||
        hasConfiguredModelId(initialAgent.model)
      ) {
        return null;
      }

      if (hasConfiguredModelId(preference.readCached('agent.default_model_id'))) return null;

      await tx
        .update(agentTable)
        .set({
          model: uniqueModelId,
          updatedAt: monotonicUpdateTimestamp(agentTable.updatedAt),
        })
        .where(eq(agentTable.id, initialAgent.id));

      const publishPreference = await preference.writeInTx(
        tx,
        'agent.default_model_id',
        uniqueModelId,
      );

      assertCurrent();
      if (hasConfiguredModelId(preference.readCached('agent.default_model_id'))) {
        throw new AdoptionConflictError();
      }
      return { agentId: initialAgent.id, publishPreference };
    });
  } catch (error) {
    if (error instanceof AdoptionConflictError) return false;
    throw error;
  }

  if (!outcome) return false;
  outcome.publishPreference();
  publishDataApiChanges(['/agents', `/agents/${outcome.agentId}`]);
  return true;
}
