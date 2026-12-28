import { AnthropicMessagesLanguageModel } from '@ai-sdk/anthropic/internal';
import { GoogleGenerativeAILanguageModel } from '@ai-sdk/google/internal';
import {
  OpenAICompatibleChatLanguageModel,
  OpenAICompatibleEmbeddingModel,
} from '@ai-sdk/openai-compatible';
import { OpenAIResponsesLanguageModel } from '@ai-sdk/openai/internal';
import type { LanguageModelV3, ProviderV3, RerankingModelV3 } from '@ai-sdk/provider';
import { type FetchFunction, withoutTrailingSlash } from '@ai-sdk/provider-utils';
import { OpenAICompatibleRerankingModel } from '@cherrystudio/ai-sdk-provider';

export function gatewayEndpointUrl(baseURL: string) {
  return ({ path }: { path: string; modelId: string }) => `${withoutTrailingSlash(baseURL)}${path}`;
}

export interface GatewayProvider extends ProviderV3 {
  (modelId: string): LanguageModelV3;
  rerankingModel(modelId: string): RerankingModelV3;
}

export function createGatewayModels({
  name,
  chatBaseURL,
  responsesBaseURL = chatBaseURL,
  anthropicBaseURL = chatBaseURL,
  geminiBaseURL = chatBaseURL,
  headers,
  resolveApiKey,
  fetch,
}: {
  name: string;
  chatBaseURL: string;
  responsesBaseURL?: string;
  anthropicBaseURL?: string;
  geminiBaseURL?: string;
  headers: () => Record<string, string>;
  resolveApiKey: () => string;
  fetch?: FetchFunction;
}) {
  const chat = { url: gatewayEndpointUrl(chatBaseURL), headers, fetch };
  const responses = { ...chat, url: gatewayEndpointUrl(responsesBaseURL) };

  return {
    anthropic(modelId: string) {
      const initialHeaders = headers();
      return new AnthropicMessagesLanguageModel(modelId, {
        provider: `${name}.anthropic`,
        baseURL: anthropicBaseURL,
        headers: () => ({ ...initialHeaders, 'x-api-key': resolveApiKey() }),
        fetch,
        supportedUrls: () => ({ 'image/*': [/^https?:\/\/.*$/] }),
        // Gateways may route Claude to backends that reject the structured-output beta header.
        supportsNativeStructuredOutput: false,
      });
    },
    gemini(modelId: string) {
      const initialHeaders = headers();
      return new GoogleGenerativeAILanguageModel(modelId, {
        provider: `${name}.google`,
        baseURL: geminiBaseURL,
        headers: () => ({ ...initialHeaders, 'x-goog-api-key': resolveApiKey() }),
        fetch,
        generateId: () => `${name}-${Date.now()}`,
        supportedUrls: () => ({}),
      });
    },
    compatibleChat(modelId: string) {
      return new OpenAICompatibleChatLanguageModel(modelId, {
        provider: `${name}.chat`,
        ...chat,
      });
    },
    responses(modelId: string, fileIdPrefixes?: string[]) {
      return new OpenAIResponsesLanguageModel(modelId, {
        provider: `${name}.openai-response`,
        ...responses,
        ...(fileIdPrefixes && { fileIdPrefixes }),
      });
    },
    embedding(modelId: string) {
      return new OpenAICompatibleEmbeddingModel(modelId, {
        provider: `${name}.embedding`,
        ...chat,
      });
    },
    reranking(modelId: string) {
      return new OpenAICompatibleRerankingModel(modelId, {
        provider: `${name}.rerank`,
        ...chat,
      });
    },
  };
}
