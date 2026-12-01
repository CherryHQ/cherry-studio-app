import { and, eq, inArray, isNull, ne } from 'drizzle-orm';

import type { CacheService } from '@/backend/data/CacheService';
import { publishDataApiChanges } from '@/backend/data/dataApiChanges';
import type { DbService } from '@/backend/data/db/DbService';
import {
  agentSessionTable,
  agentTable,
  aiUsageRecordTable,
  DEFAULT_PREFERENCE_SCOPE,
  desktopConnectionTable,
  monotonicUpdateTimestamp,
  paintingTable,
  preferenceTable,
  userModelTable,
  userProviderTable,
} from '@/backend/data/db/schemas';
import type { PreferenceService } from '@/backend/data/PreferenceService';
import { CLOUD_PROVIDER_ID } from '@/shared/contracts/cloud';
import { isEnterpriseProfile } from '@/shared/data/activeProfile';
import type { PreferenceKeyType } from '@/shared/data/preference';
import { createUniqueModelId } from '@/shared/data/types/model';

const MODEL_DEFAULT_PREFERENCE_KEYS = [
  'agent.default_model_id',
  'agent.session_naming.model_id',
  'feature.translate.model_id',
  'feature.paintings.default_model_id',
] as const satisfies readonly PreferenceKeyType[];

export type AdoptCloudDefaultModelDependencies = {
  db: DbService;
  preference: PreferenceService;
  cache: CacheService;
};

/**
 * Adopts the catalog's default Cloud model into `agent.default_model_id` and the untouched
 * initial seeded Agent once after sign-in, strictly for brand-new installations.
 */
export async function adoptCloudDefaultModel(
  { db, preference, cache }: AdoptCloudDefaultModelDependencies,
  modelId: string,
  assertCurrent: () => void,
): Promise<boolean> {
  assertCurrent();
  if (isEnterpriseProfile()) return false;
  if (cache.getPersist('cloud.default_model_adopted')) return false;
  if (MODEL_DEFAULT_PREFERENCE_KEYS.some((key) => preference.readCached(key) !== null)) {
    return false;
  }

  const uniqueModelId = createUniqueModelId(CLOUD_PROVIDER_ID, modelId);
  const outcome = await db.withWriteTx(async (tx) => {
    assertCurrent();

    const providers = await tx
      .select({
        providerId: userProviderTable.providerId,
        presetProviderId: userProviderTable.presetProviderId,
        isEnabled: userProviderTable.isEnabled,
        apiKeys: userProviderTable.apiKeys,
      })
      .from(userProviderTable);
    const cloudProvider = providers.find((row) => row.providerId === CLOUD_PROVIDER_ID);
    if (!cloudProvider?.isEnabled) return null;
    const hasConfiguredOtherProvider = providers.some(
      (row) =>
        row.providerId !== CLOUD_PROVIDER_ID &&
        (row.isEnabled || (row.apiKeys?.length ?? 0) > 0 || row.presetProviderId === null),
    );
    if (hasConfiguredOtherProvider) return null;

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

    const [otherModel] = await tx
      .select({ id: userModelTable.id })
      .from(userModelTable)
      .where(ne(userModelTable.providerId, CLOUD_PROVIDER_ID))
      .limit(1);
    if (otherModel) return null;

    const storedPreferences = await tx
      .select({ key: preferenceTable.key, value: preferenceTable.value })
      .from(preferenceTable)
      .where(
        and(
          eq(preferenceTable.scope, DEFAULT_PREFERENCE_SCOPE),
          inArray(preferenceTable.key, MODEL_DEFAULT_PREFERENCE_KEYS),
        ),
      );
    if (storedPreferences.some((row) => row.value !== null)) return null;

    const [sessionRow] = await tx
      .select({ id: agentSessionTable.id })
      .from(agentSessionTable)
      .limit(1);
    if (sessionRow) return null;

    const [usageRow] = await tx
      .select({ id: aiUsageRecordTable.id })
      .from(aiUsageRecordTable)
      .limit(1);
    if (usageRow) return null;

    const [paintingRow] = await tx.select({ id: paintingTable.id }).from(paintingTable).limit(1);
    if (paintingRow) return null;

    const [connectionRow] = await tx
      .select({ id: desktopConnectionTable.id })
      .from(desktopConnectionTable)
      .limit(1);
    if (connectionRow) return null;

    const agents = await tx
      .select({
        id: agentTable.id,
        model: agentTable.model,
        deletedAt: agentTable.deletedAt,
      })
      .from(agentTable)
      .where(isNull(agentTable.managedRemoteId))
      .limit(2);
    if (agents.length !== 1) return null;
    const [initialAgent] = agents;
    if (!initialAgent || initialAgent.deletedAt !== null || initialAgent.model !== null) {
      return null;
    }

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
    return { agentId: initialAgent.id, publishPreference };
  });

  if (!outcome) return false;
  outcome.publishPreference();
  cache.setPersist('cloud.default_model_adopted', true);
  publishDataApiChanges(['/agents', `/agents/${outcome.agentId}`]);
  return true;
}
