import type { AgentService } from '@/backend/data/services/AgentService';
import type { ModelService } from '@/backend/data/services/ModelService';
import type { ProviderService } from '@/backend/data/services/ProviderService';
import { CLOUD_PROVIDER_ID } from '@/shared/contracts/cloud';
import type { ModelsModule } from '@/shared/contracts/models';
import type { ModelSetupModule, OnboardingModelSelection } from '@/shared/contracts/modelSetup';
import { ProviderSetupError, type ProvidersModule } from '@/shared/contracts/providers';
import { DEFAULT_INITIAL_AGENT_AVATAR } from '@/shared/data/types/agent';
import { createUniqueModelId, type UniqueModelId } from '@/shared/data/types/model';

import { selectInitialModelsToAutoAdd } from './initialModels';

type Dependencies = {
  agents: Pick<AgentService, 'list' | 'update' | 'create'>;
  store: Pick<ModelService, 'getById' | 'createDtos' | 'update'>;
  providers: Pick<ProvidersModule, 'enable'>;
  providerData: Pick<ProviderService, 'getByProviderId'>;
  models: Pick<ModelsModule, 'pull' | 'reconcile'>;
  finish(modelId: UniqueModelId): Promise<void>;
};

export function createModelSetupModule({
  agents,
  store,
  providers,
  providerData,
  models,
  finish,
}: Dependencies): ModelSetupModule {
  async function prepare(selection: OnboardingModelSelection, signal: AbortSignal) {
    const { providerId, modelId } = selection.kind === 'catalog' ? selection.model : selection;
    const id = createUniqueModelId(providerId, modelId.trim());
    let model = await store.getById(id);
    signal.throwIfAborted();
    if (providerId === CLOUD_PROVIDER_ID) {
      if (!model) throw new Error('Cloud model is no longer available');
      return model.id;
    }
    if (!model) {
      if (selection.kind === 'manual') {
        const provider = await providerData.getByProviderId(providerId);
        signal.throwIfAborted();
        [model] = await store.createDtos([
          {
            providerId,
            modelId: modelId.trim(),
            endpointTypes: provider.defaultChatEndpoint
              ? [provider.defaultChatEndpoint]
              : undefined,
          },
        ]);
      } else {
        await models.reconcile(providerId, { toAdd: [selection.model] });
        signal.throwIfAborted();
        model = await store.getById(id);
      }
      if (!model) throw new Error('Model was not saved');
    }
    signal.throwIfAborted();
    if (!model.isEnabled) await store.update(providerId, model.modelId, { isEnabled: true });
    signal.throwIfAborted();
    await providers.enable(providerId);
    return model.id;
  }

  // Re-read persisted agents on every attempt, including after a failed preference write.
  async function bindAgent(model: UniqueModelId, name: string, signal: AbortSignal) {
    let seen = 0;
    for (let page = 1; ; page++) {
      const { items, total } = await agents.list({ page });
      signal.throwIfAborted();
      const matching = items.find((agent) => agent.model === model);
      if (matching) return matching;
      if (total === 1 && items[0] && !items[0].model) return agents.update(items[0].id, { model });
      seen += items.length;
      if (!items.length || seen >= total) break;
    }
    return agents.create({ avatar: DEFAULT_INITIAL_AGENT_AVATAR, model, name });
  }

  return {
    async completeOnboarding({ selection, agentName, signal }) {
      signal.throwIfAborted();
      const modelId = await prepare(selection, signal);
      signal.throwIfAborted();
      const agent = await bindAgent(modelId, agentName, signal);
      signal.throwIfAborted();
      await finish(modelId);
      return { agentId: agent.id, modelId };
    },
    async provisionProvider(providerId, signal) {
      const result = await models.pull(providerId, signal);
      signal.throwIfAborted();
      if (result.status === 'changes') {
        const toAdd = selectInitialModelsToAutoAdd(result.preview.added);
        if (toAdd.length) await models.reconcile(providerId, { toAdd });
      }
      signal.throwIfAborted();
      try {
        await providers.enable(providerId);
      } catch (error) {
        // A valid preview can still lack a usable model. Keep it for manual selection.
        if (!(error instanceof ProviderSetupError)) throw error;
      }
      return result;
    },
  };
}
