import { ENDPOINT_TYPE, type EndpointType } from '@cherrystudio/provider-registry';
import { and, eq, inArray, or } from 'drizzle-orm';

import type { Database } from '@/backend/data/db/DbService';
import { userModelTable, userProviderTable } from '@/backend/data/db/schemas';
import type { InsertUserModelRow, InsertUserProviderRow } from '@/backend/data/db/schemas';
import { inferCustomModelReasoning } from '@/backend/data/services/ProviderRegistryService';
import { insertManyWithOrderKey } from '@/backend/data/services/utils/orderKey';
import {
  hasProjectionChanges,
  projectionInsertBatches,
} from '@/backend/data/services/utils/projectionRows';
import {
  CLOUD_AUTO_MODEL_ID,
  CLOUD_DEFAULT_CHAT_ENDPOINT,
  CLOUD_PROVIDER_ID,
  type CloudModel,
} from '@/shared/contracts/cloud';
import {
  createUniqueModelId,
  MODEL_CAPABILITY,
  type ModelCapability,
} from '@/shared/data/types/model';

function projectCapabilities(model: CloudModel): ModelCapability[] {
  return model.capabilities.filter((capability): capability is ModelCapability =>
    [
      MODEL_CAPABILITY.FUNCTION_CALL,
      MODEL_CAPABILITY.REASONING,
      MODEL_CAPABILITY.IMAGE_RECOGNITION,
    ].some((supported) => supported === capability),
  );
}

/** Retain rows referenced by history and revoke availability for models omitted by the snapshot. */
export async function projectCloudModels(
  tx: Database,
  origin: string | null,
  models: readonly CloudModel[],
  assertCurrent: () => void,
  hiddenModels: readonly CloudModel[] = [],
  enableProvider = false,
): Promise<string[]> {
  assertCurrent();
  const providerWhere = eq(userProviderTable.providerId, CLOUD_PROVIDER_ID);
  const modelScope = eq(userModelTable.providerId, CLOUD_PROVIDER_ID);
  if (origin === null) {
    if (models.length || hiddenModels.length)
      throw new Error('Cloud models require a configured API origin');
  } else {
    const [provider] = await tx.select().from(userProviderTable).where(providerWhere);
    const values = {
      endpointConfigs: {
        'anthropic-messages': { baseUrl: origin, adapterFamily: 'anthropic' },
        'openai-chat-completions': { baseUrl: origin, adapterFamily: 'openai-compatible' },
      },
      defaultChatEndpoint: CLOUD_DEFAULT_CHAT_ENDPOINT,
      apiKeys: [],
      authConfig: { type: 'api-key' },
      ...(enableProvider ? { isEnabled: true } : {}),
    } satisfies Partial<InsertUserProviderRow>;
    if (provider && hasProjectionChanges(provider, values)) {
      await tx.update(userProviderTable).set(values).where(providerWhere);
    }
  }
  const seenModelIds = new Set<string>();
  const allEntries: { model: CloudModel; isHidden: boolean }[] = [];
  for (const model of models) {
    if (seenModelIds.has(model.id)) continue;
    seenModelIds.add(model.id);
    allEntries.push({ model, isHidden: false });
  }
  for (const model of hiddenModels) {
    if (seenModelIds.has(model.id)) continue;
    seenModelIds.add(model.id);
    allEntries.push({ model, isHidden: true });
  }
  if (allEntries.length === 0) {
    assertCurrent();
    const revoked = await tx
      .update(userModelTable)
      .set({ isEnabled: false, isHidden: true })
      .where(
        and(modelScope, or(eq(userModelTable.isEnabled, true), eq(userModelTable.isHidden, false))),
      )
      .returning({ id: userModelTable.id });
    assertCurrent();
    return revoked.map((row) => row.id);
  }
  const previous = await tx.select().from(userModelTable).where(modelScope);
  const existingModels = new Map(previous.map((model) => [model.id, model]));
  const incomingIds = new Set<string>(
    allEntries.map(({ model }) => createUniqueModelId(CLOUD_PROVIDER_ID, model.id)),
  );
  const removedIds = previous
    .filter((row) => !incomingIds.has(row.id) && (row.isEnabled || !row.isHidden))
    .map((row) => row.id);
  const disableBatchSize = 500;
  for (let start = 0; start < removedIds.length; start += disableBatchSize) {
    assertCurrent();
    await tx
      .update(userModelTable)
      .set({ isEnabled: false, isHidden: true })
      .where(inArray(userModelTable.id, removedIds.slice(start, start + disableBatchSize)));
  }
  const newModels = new Map<string, Omit<InsertUserModelRow, 'orderKey'>>();
  for (const { model, isHidden } of allEntries) {
    assertCurrent();
    const id = createUniqueModelId(CLOUD_PROVIDER_ID, model.id);
    if (newModels.has(id)) continue;
    const capabilities = projectCapabilities(model);
    const values = {
      modelId: model.id,
      name: model.display_name,
      capabilities,
      capabilitiesExplicit: true,
      contextWindow: model.context_window ?? null,
      maxOutputTokens: model.max_output_tokens ?? null,
      endpointTypes: (model.id === CLOUD_AUTO_MODEL_ID
        ? [CLOUD_DEFAULT_CHAT_ENDPOINT, ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS]
        : [model.endpoint_type]) as EndpointType[],
      supportsStreaming: true,
      reasoning:
        inferCustomModelReasoning(model.id, undefined, {
          declaredReasoning: capabilities.includes(MODEL_CAPABILITY.REASONING),
        }) ?? null,
      isEnabled: true,
      isHidden,
    };
    const existing = existingModels.get(id);
    if (!existing) {
      newModels.set(id, { ...values, id, providerId: CLOUD_PROVIDER_ID });
    } else if (hasProjectionChanges(existing, values)) {
      await tx.update(userModelTable).set(values).where(eq(userModelTable.id, id));
      existingModels.set(id, { ...existing, ...values });
    }
  }
  for (const batch of projectionInsertBatches([...newModels.values()])) {
    assertCurrent();
    await insertManyWithOrderKey(tx, userModelTable, batch, {
      pkColumn: userModelTable.id,
      scope: modelScope,
    });
  }
  assertCurrent();
  return [...existingModels.keys(), ...newModels.keys()];
}
