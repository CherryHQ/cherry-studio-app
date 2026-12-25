import { and, asc, eq, isNull } from 'drizzle-orm';

import { publishDataApiChanges } from '@/backend/data/dataApiChanges';
import type { DbService } from '@/backend/data/db/DbService';
import {
  agentTable,
  appStateTable,
  DEFAULT_PREFERENCE_SCOPE,
  INITIAL_AGENT_RETIRED_KEY,
  monotonicUpdateTimestamp,
  preferenceTable,
  userModelTable,
  userProviderTable,
} from '@/backend/data/db/schemas';
import type { PreferenceService } from '@/backend/data/preference';
import { CLOUD_PROVIDER_ID } from '@/shared/contracts/cloud';
import { isEnterpriseProfile } from '@/shared/data/activeProfile';
import { createUniqueModelId, type UniqueModelId } from '@/shared/data/types/model';

export type AdoptCloudDefaultModelDependencies = {
  db: DbService;
  preference: PreferenceService;
};

class AdoptionConflictError extends Error {
  override readonly name = 'AdoptionConflictError';
}

function hasConfiguredModelId(value: unknown): boolean {
  return typeof value === 'string' && value.trim().length > 0;
}

/**
 * Sign-in seeds both empty defaults. Plan activation can replace either default
 * if it is empty or still points to a free Cloud model.
 */
export async function adoptCloudDefaultModel(
  { db, preference }: AdoptCloudDefaultModelDependencies,
  modelId: string,
  assertCurrent: () => void,
  activationFreeModelIds?: ReadonlySet<UniqueModelId>,
): Promise<boolean> {
  assertCurrent();
  if (isEnterpriseProfile()) return false;
  const cachedDefault = preference.readCached('agent.default_model_id');
  const canReplace = (value: unknown) =>
    !hasConfiguredModelId(value) || activationFreeModelIds?.has(value as UniqueModelId) === true;
  if (!activationFreeModelIds && !canReplace(cachedDefault)) return false;

  const uniqueModelId = createUniqueModelId(CLOUD_PROVIDER_ID, modelId);
  let outcome: { agentId?: string; publishPreference?: () => void } | null;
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

      const [retiredInitial] = await tx
        .select({ key: appStateTable.key })
        .from(appStateTable)
        .where(eq(appStateTable.key, INITIAL_AGENT_RETIRED_KEY))
        .limit(1);
      const [initialAgent] = retiredInitial
        ? []
        : await tx
            .select({
              id: agentTable.id,
              model: agentTable.model,
              deletedAt: agentTable.deletedAt,
            })
            .from(agentTable)
            .where(isNull(agentTable.managedRemoteId))
            .orderBy(asc(agentTable.createdAt), asc(agentTable.id))
            .limit(1);
      const updateDefault =
        canReplace(cachedDefault) &&
        canReplace(storedDefault?.value) &&
        storedDefault?.value !== uniqueModelId;
      const updateAgent =
        initialAgent?.deletedAt === null &&
        canReplace(initialAgent.model) &&
        initialAgent.model !== uniqueModelId;

      if (!activationFreeModelIds && (!updateDefault || !updateAgent)) return null;
      if (!updateDefault && !updateAgent) return null;

      if (updateAgent) {
        await tx
          .update(agentTable)
          .set({
            model: uniqueModelId,
            updatedAt: monotonicUpdateTimestamp(agentTable.updatedAt),
          })
          .where(eq(agentTable.id, initialAgent.id));
      }
      const publishPreference = updateDefault
        ? await preference.writeInTx(tx, 'agent.default_model_id', uniqueModelId)
        : undefined;

      assertCurrent();
      if (updateDefault && preference.readCached('agent.default_model_id') !== cachedDefault) {
        throw new AdoptionConflictError();
      }
      return { agentId: updateAgent ? initialAgent.id : undefined, publishPreference };
    });
  } catch (error) {
    if (error instanceof AdoptionConflictError) return false;
    throw error;
  }

  if (!outcome) return false;
  outcome.publishPreference?.();
  if (outcome.agentId) publishDataApiChanges(['/agents', `/agents/${outcome.agentId}`]);
  return true;
}
