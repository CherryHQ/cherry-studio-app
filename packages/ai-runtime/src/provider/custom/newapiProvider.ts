/**
 * NewAPI Provider
 *
 * Multi-backend API gateway (One API / New API) that routes models by endpoint_type:
 * - anthropic -> Anthropic SDK
 * - gemini -> Google SDK
 * - openai-response -> OpenAI Responses SDK
 * - openai / image-generation -> OpenAI Compatible SDK
 * - embedding -> OpenAI Compatible Embedding SDK
 * - jina-rerank -> OpenAI Compatible Reranking SDK
 * - fallback -> OpenAI Compatible SDK
 *
 * The endpointType is set per-request via provider settings, based on the model's endpoint_type field.
 */
import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { OpenAICompatibleImageModel } from '@ai-sdk/openai-compatible';
import type { LanguageModelV3 } from '@ai-sdk/provider';
import { type FetchFunction, loadApiKey } from '@ai-sdk/provider-utils';

import {
  createGatewayModels,
  gatewayEndpointUrl,
  type GatewayProvider,
} from './gateway/gatewayModels';

export const NEWAPI_PROVIDER_NAME = 'newapi' as const;

export type NewApiEndpointType =
  | 'openai'
  | 'openai-response'
  | 'anthropic'
  | 'gemini'
  | 'image-generation'
  | 'jina-rerank'
  | 'embedding';

export interface NewApiProviderSettings {
  apiKey?: string;
  baseURL?: string;
  headers?: Record<string, string>;
  fetch?: FetchFunction;
  endpointType?: NewApiEndpointType;
}

export type NewApiProvider = GatewayProvider;

export function createNewApi(options: NewApiProviderSettings = {}): NewApiProvider {
  const { baseURL = '', fetch: customFetch, endpointType } = options;

  const resolveApiKey = () =>
    loadApiKey({
      apiKey: options.apiKey,
      environmentVariableName: 'NEWAPI_API_KEY',
      description: 'NewAPI',
    });

  const authHeaders = (): Record<string, string> => ({
    Authorization: `Bearer ${resolveApiKey()}`,
    ...options.headers,
  });

  const models = createGatewayModels({
    name: NEWAPI_PROVIDER_NAME,
    chatBaseURL: baseURL,
    headers: authHeaders,
    resolveApiKey,
    fetch: customFetch,
  });
  const url = gatewayEndpointUrl(baseURL);

  const createChatModel = (modelId: string): LanguageModelV3 => {
    switch (endpointType) {
      case 'anthropic':
        return models.anthropic(modelId);
      case 'gemini':
        return models.gemini(modelId);
      case 'openai-response':
        return models.responses(modelId);
      case 'embedding':
        throw new Error('Use embeddingModel() for embedding endpoint type');
      case 'jina-rerank':
        throw new Error('Use rerankingModel() for jina-rerank endpoint type');
      default:
        return models.compatibleChat(modelId);
    }
  };

  const provider = (modelId: string) => createChatModel(modelId);
  provider.specificationVersion = 'v3' as const;

  provider.languageModel = createChatModel;

  provider.embeddingModel = models.embedding;

  provider.imageModel = (modelId: string) =>
    endpointType === 'gemini'
      ? createGoogleGenerativeAI({
          apiKey: resolveApiKey(),
          baseURL,
          headers: { ...authHeaders(), 'x-goog-api-key': resolveApiKey() },
          fetch: customFetch,
        }).image(modelId)
      : new OpenAICompatibleImageModel(modelId, {
          provider: `${NEWAPI_PROVIDER_NAME}.image`,
          url,
          headers: authHeaders,
          fetch: customFetch,
        });

  provider.rerankingModel = models.reranking;

  return provider;
}
