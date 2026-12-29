import { extensionRegistry } from '@cherrystudio/ai-core/provider';
import { isImageTransportDescriptorSupported } from '@cherrystudio/ai-runtime/image';
import {
  isVertexProvider,
  type ModelListResult,
  registerProviderExtensions,
  resolveAiSdkProviderId,
  resolveEffectiveEndpoint,
  resolveVertexImageModel,
  supportsVertexImageEndpoint,
  usesArkImageProtocol,
} from '@cherrystudio/ai-runtime/provider';
import { ENDPOINT_TYPE } from '@cherrystudio/provider-registry';

import type { ProviderAccountAdapter } from '@/backend/services/providers/account/providerAccountAdapter';
import { getProviderConfigurationIssue } from '@/backend/services/providers/providerConfiguration';
import type { PaintingModelListItem } from '@/shared/data/api/schemas/models';
import { isOpenAiOidcProvider } from '@/shared/data/providerOAuth';
import type { Model } from '@/shared/data/types/model';
import type { AuthConfig, Provider } from '@/shared/data/types/provider';
import { isImageGenerationModel, isTextGenerationModel } from '@/shared/utils/modelPurpose';

/**
 * Conversation-serving support as answered by the bound Agent Runtime. The
 * provider layer stays runtime-agnostic: the composition root supplies the
 * implementation alongside the Runtime binding, so replacing the Runtime
 * replaces this answer with it.
 */
export interface LanguageServingSupport {
  readonly providerAccounts?: ProviderAccountAdapter;
  listAuthenticatedModels?(
    provider: Provider,
    signal: AbortSignal,
  ): Promise<ModelListResult | undefined>;
  supportsLanguageModel(provider: Provider, model: Model): boolean;
}

export interface SystemModelSupport {
  /**
   * Whether one configured model can be executed by at least one product
   * feature currently shipped on mobile. Conversation support is owned by the
   * bound Runtime; image generation remains an independent AI SDK capability,
   * so either path is sufficient to admit the model.
   */
  isModelSupportedBySystem(provider: Provider, model: Model): boolean;
  filterModelsSupportedBySystem(models: readonly Model[], providers: readonly Provider[]): Model[];
  listPaintingModels(
    models: readonly Model[],
    providers: readonly Provider[],
    getAuthConfig: (providerId: string) => Promise<AuthConfig | null>,
  ): Promise<PaintingModelListItem[]>;
}

export function createSystemModelSupport(language: LanguageServingSupport): SystemModelSupport {
  const isModelSupportedBySystem = (provider: Provider, model: Model): boolean => {
    if (isImageGenerationModel(model) && isImageGenerationSupported(provider, model)) {
      return true;
    }

    return isTextGenerationModel(model) && language.supportsLanguageModel(provider, model);
  };

  return {
    listPaintingModels: async (models, providers, getAuthConfig) => {
      const providersById = new Map(providers.map((provider) => [provider.id, provider]));
      const authByProvider = new Map<string, Promise<AuthConfig | null>>();
      const candidates = models.filter((model) => !model.isHidden && isImageGenerationModel(model));
      const items = await Promise.all(
        candidates.map(async (model): Promise<PaintingModelListItem | undefined> => {
          const provider = providersById.get(model.providerId);
          if (!provider?.isEnabled) return undefined;
          const supported = isImageGenerationSupported(provider, model);
          if (!isVertexProvider(provider)) return supported ? model : undefined;
          if (!supported) return { ...model, paintingIssue: 'unsupported-vertex-image' };
          let auth = authByProvider.get(provider.id);
          if (!auth) {
            auth = getAuthConfig(provider.id);
            authByProvider.set(provider.id, auth);
          }
          const issue = getProviderConfigurationIssue(
            { ...provider, authType: 'iam-gcp' },
            [],
            await auth,
            false,
            {
              baseUrl:
                provider.endpointConfigs?.[ENDPOINT_TYPE.GOOGLE_GENERATE_CONTENT]?.baseUrl ?? '',
            },
          );
          return issue ? { ...model, paintingIssue: issue } : model;
        }),
      );
      return items.filter((item) => item !== undefined);
    },
    filterModelsSupportedBySystem: (models, providers) => {
      const providersById = new Map(providers.map((provider) => [provider.id, provider]));

      return models.filter((model) => {
        const provider = providersById.get(model.providerId);
        return provider ? isModelSupportedBySystem(provider, model) : false;
      });
    },
    isModelSupportedBySystem,
  };
}

function isImageGenerationSupported(provider: Provider, model: Model): boolean {
  // The image path selects API keys only, and this provider has none.
  if (isOpenAiOidcProvider(provider)) return false;
  if (isVertexProvider(provider)) {
    return Boolean(
      resolveVertexImageModel(model.apiModelId ?? model.modelId) &&
      supportsVertexImageEndpoint(provider, model.endpointTypes?.[0]),
    );
  }
  const providerId = provider.presetProviderId ?? provider.id;
  const { baseUrl, endpointType } = resolveEffectiveEndpoint(provider, model);
  const aiSdkProviderId = resolveAiSdkProviderId(
    provider,
    endpointType ?? ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS,
  );
  const extensionId =
    providerId === 'qwencloud'
      ? 'dashscope'
      : usesArkImageProtocol({ provider, aiSdkProviderId, baseUrl })
        ? 'doubao'
        : aiSdkProviderId;
  let extension = extensionRegistry.get(extensionId);
  if (!extension) {
    registerProviderExtensions();
    extension = extensionRegistry.get(extensionId);
  }
  if (extension?.config.supportsImageGeneration !== true) return false;
  const modes = Object.values(model.imageGeneration?.modes ?? {});
  if (modes.length === 0) return isImageTransportDescriptorSupported(providerId, undefined);
  return modes.some((definition) =>
    isImageTransportDescriptorSupported(
      providerId,
      definition?.vendorTransport
        ? { ...definition.vendorTransport, id: model.apiModelId ?? model.modelId }
        : undefined,
    ),
  );
}
