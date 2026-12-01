import { and, eq, inArray, isNull, ne } from 'drizzle-orm';

import { publishDataApiChanges } from '@/backend/data/dataApiChanges';
import type { Database, DbService } from '@/backend/data/db/DbService';
import {
  agentGlobalSkillTable,
  agentSessionTable,
  agentTable,
  aiUsageRecordTable,
  appStateTable,
  CLOUD_DEFAULT_MODEL_ADOPTED_KEY,
  DEFAULT_PREFERENCE_SCOPE,
  desktopConnectionTable,
  fileEntryTable,
  mcpServerTable,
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
import {
  CHERRY_AGENT_AVATAR,
  DEFAULT_AGENT_MODE,
  DEFAULT_AGENT_TOOL_APPROVAL_MODE,
} from '@/shared/data/types/agent';
import { createUniqueModelId } from '@/shared/data/types/model';
import type { AuthConfig } from '@/shared/data/types/provider';

const MODEL_DEFAULT_PREFERENCE_KEYS = [
  'agent.default_model_id',
  'agent.session_naming.model_id',
  'feature.translate.model_id',
  'feature.paintings.default_model_id',
] as const satisfies readonly PreferenceKeyType[];

export type AdoptCloudDefaultModelDependencies = {
  db: DbService;
  preference: PreferenceService;
};

function hasConfiguredAuthConfig(authConfig: AuthConfig | null): boolean {
  if (!authConfig) return false;
  switch (authConfig.type) {
    case 'api-key':
      return false;
    case 'iam-aws':
      return Boolean(
        authConfig.region.trim() ||
        authConfig.accessKeyId?.trim() ||
        authConfig.secretAccessKey?.trim(),
      );
    case 'api-key-aws':
      return Boolean(authConfig.region.trim());
    case 'iam-gcp':
      return Boolean(
        authConfig.project.trim() ||
        authConfig.location.trim() ||
        (authConfig.credentials && Object.keys(authConfig.credentials).length > 0),
      );
    case 'iam-azure':
      return Boolean(authConfig.apiVersion.trim() || authConfig.deploymentId?.trim());
  }
}

async function hasExistingUserActivity(tx: Database): Promise<boolean> {
  const rows = await Promise.all([
    tx.select({ id: agentSessionTable.id }).from(agentSessionTable).limit(1),
    tx.select({ id: aiUsageRecordTable.id }).from(aiUsageRecordTable).limit(1),
    tx.select({ id: paintingTable.id }).from(paintingTable).limit(1),
    tx.select({ id: desktopConnectionTable.id }).from(desktopConnectionTable).limit(1),
    tx.select({ id: mcpServerTable.id }).from(mcpServerTable).limit(1),
    tx.select({ id: agentGlobalSkillTable.id }).from(agentGlobalSkillTable).limit(1),
    tx.select({ id: fileEntryTable.id }).from(fileEntryTable).limit(1),
  ]);
  return rows.some((result) => result.length > 0);
}

/**
 * Adopts the catalog's default Cloud model into `agent.default_model_id` and the untouched
 * initial seeded Agent once after sign-in, strictly for brand-new installations.
 */
export async function adoptCloudDefaultModel(
  { db, preference }: AdoptCloudDefaultModelDependencies,
  modelId: string,
  assertCurrent: () => void,
): Promise<boolean> {
  assertCurrent();
  if (isEnterpriseProfile()) return false;
  if (MODEL_DEFAULT_PREFERENCE_KEYS.some((key) => preference.readCached(key) !== null)) {
    return false;
  }

  const uniqueModelId = createUniqueModelId(CLOUD_PROVIDER_ID, modelId);
  const outcome = await db.withWriteTx(async (tx) => {
    assertCurrent();

    const [adoptedRow] = await tx
      .select({ value: appStateTable.value })
      .from(appStateTable)
      .where(eq(appStateTable.key, CLOUD_DEFAULT_MODEL_ADOPTED_KEY))
      .limit(1);
    if (adoptedRow?.value === true) return null;

    const providers = await tx
      .select({
        providerId: userProviderTable.providerId,
        presetProviderId: userProviderTable.presetProviderId,
        isEnabled: userProviderTable.isEnabled,
        apiKeys: userProviderTable.apiKeys,
        authConfig: userProviderTable.authConfig,
      })
      .from(userProviderTable);
    const cloudProvider = providers.find((row) => row.providerId === CLOUD_PROVIDER_ID);
    if (!cloudProvider?.isEnabled) return null;
    const hasConfiguredOtherProvider = providers.some(
      (row) =>
        row.providerId !== CLOUD_PROVIDER_ID &&
        (row.isEnabled ||
          (row.apiKeys?.length ?? 0) > 0 ||
          row.presetProviderId === null ||
          hasConfiguredAuthConfig(row.authConfig)),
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

    if (await hasExistingUserActivity(tx)) return null;

    const agents = await tx
      .select({
        id: agentTable.id,
        model: agentTable.model,
        deletedAt: agentTable.deletedAt,
        instructions: agentTable.instructions,
        avatar: agentTable.avatar,
        mode: agentTable.mode,
        toolApprovalMode: agentTable.toolApprovalMode,
      })
      .from(agentTable)
      .where(isNull(agentTable.managedRemoteId))
      .limit(2);
    if (agents.length !== 1) return null;
    const [initialAgent] = agents;
    if (
      !initialAgent ||
      initialAgent.deletedAt !== null ||
      initialAgent.model !== null ||
      initialAgent.instructions.trim() !== '' ||
      (initialAgent.avatar !== null && initialAgent.avatar !== CHERRY_AGENT_AVATAR) ||
      initialAgent.mode !== DEFAULT_AGENT_MODE ||
      initialAgent.toolApprovalMode !== DEFAULT_AGENT_TOOL_APPROVAL_MODE
    ) {
      return null;
    }

    if (MODEL_DEFAULT_PREFERENCE_KEYS.some((key) => preference.readCached(key) !== null)) {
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

    const description = 'Whether the post-sign-in Cherry Cloud default model has been adopted';
    await tx
      .insert(appStateTable)
      .values({
        key: CLOUD_DEFAULT_MODEL_ADOPTED_KEY,
        value: true,
        description,
      })
      .onConflictDoUpdate({
        target: appStateTable.key,
        set: {
          value: true,
          updatedAt: Date.now(),
        },
      });

    assertCurrent();
    return { agentId: initialAgent.id, publishPreference };
  });

  if (!outcome) return false;
  outcome.publishPreference();
  publishDataApiChanges(['/agents', `/agents/${outcome.agentId}`]);
  return true;
}
