/**
 * AiHubMix Provider
 *
 * Multi-backend API gateway that routes models by model ID prefix:
 * - claude* -> Anthropic SDK
 * - gemini* -> Google SDK
 * - others -> OpenAI Responses SDK (default)
 *
 * All requests include the APP-Code header.
 */
import { OpenAIChatLanguageModel, OpenAISpeechModel } from '@ai-sdk/openai/internal';
import type { LanguageModelV3 } from '@ai-sdk/provider';
import { type FetchFunction, loadApiKey, withoutTrailingSlash } from '@ai-sdk/provider-utils';
import { ENDPOINT_TYPE, type EndpointType } from '@cherrystudio/universal/data/types/model';

import {
  createGatewayModels,
  gatewayEndpointUrl,
  type GatewayProvider,
} from '../gateway/gatewayModels';
import {
  createAihubmixImageModel,
  type CreateAihubmixImageModelOptions,
} from './aihubmixImageModel';
import { resolveAihubmixChatFamily } from './aihubmixRouting';

export const AIHUBMIX_PROVIDER_NAME = 'aihubmix' as const;
const APP_CODE_HEADER = { 'APP-Code': 'MLTG2087' };

export interface AihubmixProviderSettings {
  apiKey?: string;
  baseURL?: string;
  endpointBaseURLs?: Partial<Record<EndpointType, string>>;
  headers?: Record<string, string>;
  fetch?: FetchFunction;
  onImageTaskResult?: CreateAihubmixImageModelOptions['onImageTaskResult'];
}

export type AihubmixProvider = GatewayProvider;

export function createAihubmix(options: AihubmixProviderSettings = {}): AihubmixProvider {
  const { baseURL = 'https://aihubmix.com/v1', fetch: customFetch } = options;
  const chatBaseURL = options.endpointBaseURLs?.[ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS] ?? baseURL;
  const responsesBaseURL =
    options.endpointBaseURLs?.[ENDPOINT_TYPE.OPENAI_RESPONSES] ?? chatBaseURL;
  const anthropicBaseURL = options.endpointBaseURLs?.[ENDPOINT_TYPE.ANTHROPIC_MESSAGES] ?? baseURL;

  const resolveApiKey = () =>
    loadApiKey({
      apiKey: options.apiKey,
      environmentVariableName: 'AIHUBMIX_API_KEY',
      description: 'AiHubMix',
    });

  // Note: Do not hard-code `Content-Type: application/json` here. `postJsonToApi`
  // already defaults it for JSON endpoints, while `postFormDataToApi` (used by
  // `OpenAICompatibleImageModel` for `/images/edits`) relies on fetch to set
  // `multipart/form-data; boundary=...` automatically — forcing JSON here breaks
  // image edits with "invalid character '-' in numeric literal" on the server.
  const authHeaders = (): Record<string, string> => ({
    Authorization: `Bearer ${resolveApiKey()}`,
    ...APP_CODE_HEADER,
    ...options.headers,
  });

  const chatUrl = gatewayEndpointUrl(chatBaseURL);
  const rootURL = (withoutTrailingSlash(baseURL) ?? baseURL).replace(/\/v1$/, '');
  const geminiBaseURL = options.endpointBaseURLs?.[ENDPOINT_TYPE.GOOGLE_GENERATE_CONTENT];

  const models = createGatewayModels({
    name: AIHUBMIX_PROVIDER_NAME,
    chatBaseURL,
    responsesBaseURL,
    anthropicBaseURL,
    geminiBaseURL: geminiBaseURL ?? `${rootURL}/gemini/v1beta`,
    headers: authHeaders,
    resolveApiKey,
    fetch: customFetch,
  });

  const createChatModel = (modelId: string): LanguageModelV3 => {
    switch (resolveAihubmixChatFamily(modelId)) {
      case 'anthropic':
        return models.anthropic(modelId);
      case 'gemini':
        return models.gemini(modelId);
      case 'openai-chat':
        return new OpenAIChatLanguageModel(modelId, {
          provider: `${AIHUBMIX_PROVIDER_NAME}.chat`,
          url: chatUrl,
          headers: authHeaders,
          fetch: customFetch,
        });
      case 'openai-responses':
        return models.responses(modelId, ['file-']);
      case 'compat':
        return models.compatibleChat(modelId);
    }
  };

  const provider = (modelId: string) => createChatModel(modelId);
  provider.specificationVersion = 'v3' as const;

  provider.languageModel = createChatModel;

  provider.embeddingModel = models.embedding;

  provider.imageModel = (modelId: string) =>
    createAihubmixImageModel(modelId, {
      baseURL: chatBaseURL,
      geminiBaseURL,
      onImageTaskResult: options.onImageTaskResult,
      resolveApiKey,
      headers: authHeaders,
      fetch: customFetch,
    });

  provider.speechModel = (modelId: string) =>
    new OpenAISpeechModel(modelId, {
      provider: `${AIHUBMIX_PROVIDER_NAME}.speech`,
      url: chatUrl,
      headers: authHeaders,
      fetch: customFetch,
    });

  provider.rerankingModel = models.reranking;

  return provider;
}
