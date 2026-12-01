import {
  OpenAICompatibleChatLanguageModel,
  OpenAICompatibleEmbeddingModel,
} from '@ai-sdk/openai-compatible';
import {
  type EmbeddingModelV3,
  type ImageModelV3,
  type LanguageModelV3,
  NoSuchModelError,
  type ProviderV3,
} from '@ai-sdk/provider';
import { type FetchFunction, loadApiKey, withoutTrailingSlash } from '@ai-sdk/provider-utils';

export type CompatibleProviderSettings = {
  apiKey?: string;
  baseURL?: string;
  headers?: Record<string, string>;
  fetch?: FetchFunction;
  includeUsage?: boolean;
};

export interface CompatibleProvider extends ProviderV3 {
  (modelId: string): LanguageModelV3;
  chatModel(modelId: string): LanguageModelV3;
  textEmbeddingModel(modelId: string): EmbeddingModelV3;
}

type ImageModelConstructor = new (
  modelId: string,
  config: {
    provider: string;
    url: (options: { path: string; modelId: string }) => string;
    headers: () => Record<string, string>;
    fetch?: FetchFunction;
  },
) => ImageModelV3;

type CompatibleProviderDefinition = {
  name: string;
  baseURL: string;
  environmentVariableName: string;
  description: string;
};

export function createCompatibleTextModels(
  settings: CompatibleProviderSettings,
  definition: CompatibleProviderDefinition,
  getChatOptions?: () => Pick<CompatibleProviderSettings, 'includeUsage'>,
) {
  const { fetch } = settings;
  const url = ({ path }: { path: string; modelId: string }) =>
    `${withoutTrailingSlash(definition.baseURL)}${path}`;
  const headers = () => ({
    Authorization: `Bearer ${loadApiKey({
      apiKey: settings.apiKey,
      environmentVariableName: definition.environmentVariableName,
      description: definition.description,
    })}`,
    ...settings.headers,
  });

  const request = { url, headers, fetch };
  return {
    request,
    chat: (modelId: string) =>
      new OpenAICompatibleChatLanguageModel(modelId, {
        provider: `${definition.name}.chat`,
        ...request,
        ...getChatOptions?.(),
      }),
    embedding: (modelId: string) =>
      new OpenAICompatibleEmbeddingModel(modelId, {
        provider: `${definition.name}.embedding`,
        ...request,
      }),
  };
}

export function createCompatibleProvider(
  settings: CompatibleProviderSettings,
  definition: CompatibleProviderDefinition & { imageModel?: ImageModelConstructor },
): CompatibleProvider {
  const { baseURL = definition.baseURL } = settings;
  const models = createCompatibleTextModels(settings, { ...definition, baseURL }, () => ({
    includeUsage: settings.includeUsage,
  }));
  const provider = (modelId: string) => models.chat(modelId);
  provider.specificationVersion = 'v3' as const;
  provider.languageModel = models.chat;
  provider.chatModel = models.chat;
  provider.embeddingModel = models.embedding;
  provider.textEmbeddingModel = models.embedding;
  provider.imageModel = (modelId: string) => {
    if (!definition.imageModel) throw new NoSuchModelError({ modelId, modelType: 'imageModel' });
    return new definition.imageModel(modelId, {
      provider: `${definition.name}.image`,
      ...models.request,
    });
  };
  return provider;
}
