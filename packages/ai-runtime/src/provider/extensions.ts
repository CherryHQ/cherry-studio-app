/** App-specific Provider Extensions registered alongside `coreExtensions`. */

import type { AmazonBedrockProvider, AmazonBedrockProviderSettings } from '@ai-sdk/amazon-bedrock';
import type { ByteDanceProviderSettings } from '@ai-sdk/bytedance';
import type { CerebrasProviderSettings } from '@ai-sdk/cerebras';
import type { GatewayProviderSettings } from '@ai-sdk/gateway';
import type { GoogleVertexAnthropicProvider } from '@ai-sdk/google-vertex/anthropic/edge';
import type {
  GoogleVertexProvider,
  GoogleVertexProviderSettings,
} from '@ai-sdk/google-vertex/edge';
import type {
  GoogleVertexMaasProvider,
  GoogleVertexMaasProviderSettings,
} from '@ai-sdk/google-vertex/maas/edge';
import type { GroqProviderSettings } from '@ai-sdk/groq';
import type { HuggingFaceProviderSettings } from '@ai-sdk/huggingface';
import type { MistralProviderSettings } from '@ai-sdk/mistral';
import type { PerplexityProviderSettings } from '@ai-sdk/perplexity';
import type { ProviderV3 } from '@ai-sdk/provider';
import type { TogetherAIProviderSettings } from '@ai-sdk/togetherai';
import { ProviderExtension, type ProviderExtensionConfig } from '@cherrystudio/ai-core/provider';
import {
  createGitHubCopilotOpenAICompatible,
  type GitHubCopilotProviderSettings,
} from '@opeoginni/github-copilot-openai-compatible';
import type { OllamaProviderSettings } from 'ollama-ai-provider-v2';
import { createVoyage, type VoyageProviderSettings } from 'voyage-ai-provider';

import { type AihubmixProviderSettings, createAihubmix } from './custom/aihubmix/aihubmixProvider';
import {
  createDashScopeProvider,
  type DashScopeProviderSettings,
} from './custom/dashscope/dashscopeProvider';
import { createDmxapiProvider, type DmxapiProviderSettings } from './custom/dmxapi/dmxapiProvider';
import { createGatewayWithImageModel } from './custom/gateway/gatewayProvider';
import {
  createMinimaxProvider,
  type MinimaxProviderSettings,
} from './custom/minimax/minimaxProvider';
import {
  createModelscopeProvider,
  type ModelscopeProviderSettings,
} from './custom/modelscope/modelscopeProvider';
import {
  createMoonshotProvider,
  type MoonshotProvider,
  type MoonshotProviderSettings,
} from './custom/moonshotProvider';
import { createNewApi, type NewApiProviderSettings } from './custom/newapiProvider';
import { createOllamaWithImageModel } from './custom/ollama/ollamaProvider';
import { createOvmsProvider, type OvmsProviderSettings } from './custom/ovms/ovmsProvider';
import { createPpioProvider, type PpioProviderSettings } from './custom/ppio/ppioProvider';
import {
  createSiliconProvider,
  type SiliconProviderSettings,
} from './custom/silicon/siliconProvider';
import {
  createTokenhubProvider,
  type TokenhubProviderSettings,
} from './custom/tokenhub/tokenhub-provider';
import { createZhipuProvider, type ZhipuProviderSettings } from './custom/zhipuProvider';
import { resolveVertexImageModel } from './vertex';

type GoogleVertexSettings = GoogleVertexProviderSettings & { accessToken?: string };

// Factory closures also defer local adapters and their SDK imports under Metro.
export const GoogleVertexExtension = ProviderExtension.create({
  name: 'google-vertex',
  aliases: ['vertexai', 'vertex'] as const,
  supportsImageGeneration: true,
  create: (settings?: GoogleVertexSettings) => {
    const sdk: typeof import('@ai-sdk/google-vertex/edge') =
      // eslint-disable-next-line @typescript-eslint/no-require-imports -- load this SDK only when creating its provider
      require('@ai-sdk/google-vertex/edge');
    const { accessToken, fetch: customFetch, ...options } = settings ?? {};
    if (!accessToken) return sdk.createVertex(settings);

    // The SDK's Express mode skips its Web Crypto sign-in. Use its request/response adapters
    // with the project URL and replace the Express header at the transport boundary.
    const provider = sdk.createVertex({
      ...options,
      apiKey: 'host-managed',
      fetch: (input, init) => {
        const headers = new Headers(init?.headers);
        for (const name of ['x-goog-api-key', 'x-api-key', 'api-key']) headers.delete(name);
        headers.set('Authorization', `Bearer ${accessToken}`);
        return (customFetch ?? globalThis.fetch)(input, { ...init, headers, redirect: 'error' });
      },
    });
    const image = provider.image;
    provider.image = provider.imageModel = (modelId) => {
      const model = image(modelId);
      if (resolveVertexImageModel(modelId)?.family === 'gemini') {
        // Gemini returns one image per SDK call. Let generateImage split larger batches.
        Object.defineProperty(model, 'maxImagesPerCall', { value: 1 });
      }
      return model;
    };
    return provider;
  },
} as const satisfies ProviderExtensionConfig<
  GoogleVertexSettings,
  GoogleVertexProvider,
  'google-vertex'
>);

export const GoogleVertexAnthropicExtension = ProviderExtension.create({
  name: 'google-vertex-anthropic',
  aliases: ['vertexai-anthropic'] as const,
  supportsImageGeneration: false,
  create: (settings) => {
    const sdk: typeof import('@ai-sdk/google-vertex/anthropic/edge') =
      // eslint-disable-next-line @typescript-eslint/no-require-imports -- load this SDK only when creating its provider
      require('@ai-sdk/google-vertex/anthropic/edge');
    return sdk.createVertexAnthropic(settings);
  },
} as const satisfies ProviderExtensionConfig<
  GoogleVertexProviderSettings,
  GoogleVertexAnthropicProvider,
  'google-vertex-anthropic'
>);

/**
 * Vertex MaaS — open/partner models (Llama, DeepSeek, Qwen, GLM, Kimi, gpt-oss)
 * served over Vertex's OpenAI-compatible Chat Completions endpoint. Distinct from
 * `google-vertex` (Gemini generateContent) and `google-vertex-anthropic` (Claude
 * messages); the adapter mints the GCP bearer token itself from the same iam-gcp
 * service-account credentials.
 */
export const GoogleVertexMaaSExtension = ProviderExtension.create({
  name: 'google-vertex-maas',
  aliases: ['vertexai-maas'] as const,
  supportsImageGeneration: false,
  create: (settings) => {
    const sdk: typeof import('@ai-sdk/google-vertex/maas/edge') =
      // eslint-disable-next-line @typescript-eslint/no-require-imports -- load this SDK only when creating its provider
      require('@ai-sdk/google-vertex/maas/edge');
    return sdk.createVertexMaas(settings);
  },
} as const satisfies ProviderExtensionConfig<
  GoogleVertexMaasProviderSettings,
  GoogleVertexMaasProvider,
  'google-vertex-maas'
>);

export const GitHubCopilotExtension = ProviderExtension.create({
  name: 'github-copilot-openai-compatible',
  aliases: ['copilot', 'github-copilot'] as const,
  supportsImageGeneration: false,
  // Cast because the upstream package doesn't fully implement `ProviderV3`.
  create: (options?: GitHubCopilotProviderSettings) =>
    createGitHubCopilotOpenAICompatible(options) as unknown as ProviderV3,
} as const satisfies ProviderExtensionConfig<
  GitHubCopilotProviderSettings,
  ProviderV3,
  'github-copilot-openai-compatible'
>);

export const BedrockExtension = ProviderExtension.create({
  name: 'bedrock',
  aliases: ['aws-bedrock'] as const,
  supportsImageGeneration: true,
  create: (settings) => {
    const sdk: typeof import('@ai-sdk/amazon-bedrock') =
      // eslint-disable-next-line @typescript-eslint/no-require-imports -- load this SDK only when creating its provider
      require('@ai-sdk/amazon-bedrock');
    return sdk.createAmazonBedrock(settings);
  },
} as const satisfies ProviderExtensionConfig<
  AmazonBedrockProviderSettings,
  AmazonBedrockProvider,
  'bedrock'
>);

export const PerplexityExtension = ProviderExtension.create({
  name: 'perplexity',
  supportsImageGeneration: false,
  create: (settings) => {
    let isPerplexityHost = !settings.baseURL;
    if (settings.baseURL) {
      try {
        isPerplexityHost = new URL(settings.baseURL).hostname.toLowerCase() === 'api.perplexity.ai';
      } catch {
        isPerplexityHost = false;
      }
    }
    const existingHeaders = settings.headers ?? {};
    const hasIntegrationHeader = Object.keys(existingHeaders).some(
      (key) => key.toLowerCase() === 'x-pplx-integration',
    );
    const nextSettings =
      isPerplexityHost && !hasIntegrationHeader
        ? {
            ...settings,
            headers: {
              ...existingHeaders,
              'X-Pplx-Integration': 'cherry-studio-app',
            },
          }
        : settings;
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- load this SDK only when creating its provider
    return (require('@ai-sdk/perplexity') as typeof import('@ai-sdk/perplexity')).createPerplexity(
      nextSettings,
    );
  },
} as const satisfies ProviderExtensionConfig<PerplexityProviderSettings, ProviderV3, 'perplexity'>);

export const MistralExtension = ProviderExtension.create({
  name: 'mistral',
  supportsImageGeneration: false,
  create: (settings) => {
    const sdk: typeof import('@ai-sdk/mistral') =
      // eslint-disable-next-line @typescript-eslint/no-require-imports -- load this SDK only when creating its provider
      require('@ai-sdk/mistral');
    return sdk.createMistral(settings);
  },
} as const satisfies ProviderExtensionConfig<MistralProviderSettings, ProviderV3, 'mistral'>);

export const HuggingFaceExtension = ProviderExtension.create({
  name: 'huggingface',
  aliases: ['hf', 'hugging-face'] as const,
  supportsImageGeneration: true,
  create: (settings) =>
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- load this SDK only when creating its provider
    (require('@ai-sdk/huggingface') as typeof import('@ai-sdk/huggingface')).createHuggingFace(
      settings,
    ),
} as const satisfies ProviderExtensionConfig<
  HuggingFaceProviderSettings,
  ProviderV3,
  'huggingface'
>);

export const GatewayExtension = ProviderExtension.create({
  name: 'gateway',
  aliases: ['ai-gateway'] as const,
  supportsImageGeneration: true,
  create: (...args) => createGatewayWithImageModel(...args),
} as const satisfies ProviderExtensionConfig<GatewayProviderSettings, ProviderV3, 'gateway'>);

export const CerebrasExtension = ProviderExtension.create({
  name: 'cerebras',
  supportsImageGeneration: false,
  create: (settings) => {
    const sdk: typeof import('@ai-sdk/cerebras') =
      // eslint-disable-next-line @typescript-eslint/no-require-imports -- load this SDK only when creating its provider
      require('@ai-sdk/cerebras');
    return sdk.createCerebras(settings);
  },
} as const satisfies ProviderExtensionConfig<CerebrasProviderSettings, ProviderV3, 'cerebras'>);

export const GroqExtension = ProviderExtension.create({
  name: 'groq',
  supportsImageGeneration: false,
  create: (settings) => {
    const sdk: typeof import('@ai-sdk/groq') =
      // eslint-disable-next-line @typescript-eslint/no-require-imports -- load this SDK only when creating its provider
      require('@ai-sdk/groq');
    return sdk.createGroq(settings);
  },
} as const satisfies ProviderExtensionConfig<GroqProviderSettings, ProviderV3, 'groq'>);

export const OllamaExtension = ProviderExtension.create({
  name: 'ollama',
  supportsImageGeneration: true,
  create: (options?: OllamaProviderSettings) => createOllamaWithImageModel(options),
} as const satisfies ProviderExtensionConfig<OllamaProviderSettings, ProviderV3, 'ollama'>);

export const MinimaxExtension = ProviderExtension.create({
  name: 'minimax',
  aliases: ['minimax-global'] as const,
  supportsImageGeneration: true,
  create: (...args) => createMinimaxProvider(...args),
} as const satisfies ProviderExtensionConfig<MinimaxProviderSettings, ProviderV3, 'minimax'>);

/** Moonshot (Kimi) — OpenAI-compatible chat and embedding. */
export const MoonshotExtension = ProviderExtension.create({
  name: 'moonshot',
  supportsImageGeneration: false,
  create: (...args) => createMoonshotProvider(...args),
} as const satisfies ProviderExtensionConfig<
  MoonshotProviderSettings,
  MoonshotProvider,
  'moonshot'
>);

/** AiHubMix — multi-backend gateway (claude→anthropic, gemini→google, gpt→openai-responses). */
export const AiHubMixExtension = ProviderExtension.create({
  name: 'aihubmix',
  supportsImageGeneration: true,
  create: (...args) => createAihubmix(...args),
} as const satisfies ProviderExtensionConfig<AihubmixProviderSettings, ProviderV3, 'aihubmix'>);

/** NewAPI — multi-backend gateway routed by endpoint_type. */
export const NewApiExtension = ProviderExtension.create({
  name: 'newapi',
  aliases: ['new-api', 'o3'] as const,
  supportsImageGeneration: true,
  create: (...args) => createNewApi(...args),
} as const satisfies ProviderExtensionConfig<NewApiProviderSettings, ProviderV3, 'newapi'>);

export const TogetherAIExtension = ProviderExtension.create({
  name: 'togetherai',
  aliases: ['together'] as const,
  supportsImageGeneration: true,
  create: (settings) =>
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- load this SDK only when creating its provider
    (require('@ai-sdk/togetherai') as typeof import('@ai-sdk/togetherai')).createTogetherAI(
      settings,
    ),
} as const satisfies ProviderExtensionConfig<TogetherAIProviderSettings, ProviderV3, 'togetherai'>);

/**
 * PPIO Extension - unified chat + embedding + image (async submit/poll for painting)
 */
export const PpioExtension = ProviderExtension.create({
  name: 'ppio',
  supportsImageGeneration: true,
  create: (...args) => createPpioProvider(...args),
} as const satisfies ProviderExtensionConfig<PpioProviderSettings, ProviderV3, 'ppio'>);

export const TokenhubExtension = ProviderExtension.create({
  name: 'tokenhub',
  supportsImageGeneration: true,
  create: (...args) => createTokenhubProvider(...args),
} as const satisfies ProviderExtensionConfig<TokenhubProviderSettings, ProviderV3, 'tokenhub'>);

/**
 * DMXAPI Extension - unified chat + embedding + image (single-shot for painting)
 */
export const DmxapiExtension = ProviderExtension.create({
  name: 'dmxapi',
  supportsImageGeneration: true,
  create: (...args) => createDmxapiProvider(...args),
} as const satisfies ProviderExtensionConfig<DmxapiProviderSettings, ProviderV3, 'dmxapi'>);

/**
 * SiliconFlow Extension - OpenAI-compatible chat + embedding, URL-returning sync image generation.
 */
export const SiliconExtension = ProviderExtension.create({
  name: 'silicon',
  supportsImageGeneration: true,
  create: (...args) => createSiliconProvider(...args),
} as const satisfies ProviderExtensionConfig<SiliconProviderSettings, ProviderV3, 'silicon'>);

/**
 * Zhipu Extension - OpenAI-compatible chat + embedding, URL-returning sync image generation.
 */
export const ZhipuExtension = ProviderExtension.create({
  name: 'zhipu',
  supportsImageGeneration: true,
  create: (...args) => createZhipuProvider(...args),
} as const satisfies ProviderExtensionConfig<ZhipuProviderSettings, ProviderV3, 'zhipu'>);

/**
 * Doubao (Volcengine Ark) Extension — the official `@ai-sdk/bytedance` provider, for
 * Ark's own image protocol: one `POST /images/generations` for both text-to-image and
 * reference-image edits (the generic OpenAI-compatible model would switch to a multipart
 * `/images/edits`, which Ark does not serve) plus the nested
 * `sequential_image_generation_options.max_images` group-image shape.
 *
 * Only IMAGE models are routed here by the mobile SDK configuration — chat/embedding stay on
 * the generic openai-compatible provider, and this provider throws `NoSuchModelError`
 * for them by design. Params ride under `providerOptions.bytedance`, which is why the
 * wire registration re-keys the body (see `WIRE_REGISTRY.doubao`).
 *
 * Pinned to 1.x: 2.x moves to the `ProviderV4` / `ImageModelV4` specs, which the rest of
 * the app is not on yet. It also ships Seedance video models we don't wire up yet.
 */
export const DoubaoExtension = ProviderExtension.create({
  name: 'doubao',
  supportsImageGeneration: true,
  create: (settings) => {
    const sdk: typeof import('@ai-sdk/bytedance') =
      // eslint-disable-next-line @typescript-eslint/no-require-imports -- load this SDK only when creating its provider
      require('@ai-sdk/bytedance');
    return sdk.createByteDance(settings);
  },
} as const satisfies ProviderExtensionConfig<ByteDanceProviderSettings, ProviderV3, 'doubao'>);

/**
 * OVMS Extension - unified chat + embedding + image (local OpenVINO Model Server, no auth)
 */
export const OvmsExtension = ProviderExtension.create({
  name: 'ovms',
  supportsImageGeneration: true,
  create: (...args) => createOvmsProvider(...args),
} as const satisfies ProviderExtensionConfig<OvmsProviderSettings, ProviderV3, 'ovms'>);

/**
 * ModelScope Extension - OpenAI-compatible chat + embedding, async submit/poll image
 * generation via `X-ModelScope-Async-Mode`.
 */
export const ModelscopeExtension = ProviderExtension.create({
  name: 'modelscope',
  supportsImageGeneration: true,
  create: (...args) => createModelscopeProvider(...args),
} as const satisfies ProviderExtensionConfig<ModelscopeProviderSettings, ProviderV3, 'modelscope'>);

/**
 * DashScope (Bailian) Extension - OpenAI-compatible chat + embedding,
 * native DashScope async submit/poll image generation against
 * `/api/v1/services/aigc/*`. Image baseURL is derived per-call from the
 * user's chat baseURL by `buildDashScopeConfig`, so cn/intl/proxy hosts
 * track the user's provider config without hardcoded region URLs.
 */
export const DashScopeExtension = ProviderExtension.create({
  name: 'dashscope',
  aliases: ['bailian'] as const,
  supportsImageGeneration: true,
  create: (...args) => createDashScopeProvider(...args),
} as const satisfies ProviderExtensionConfig<DashScopeProviderSettings, ProviderV3, 'dashscope'>);

/**
 * Voyage AI Extension - embeddings and reranking
 */
export const VoyageExtension = ProviderExtension.create({
  name: 'voyage',
  aliases: ['voyageai'] as const,
  supportsImageGeneration: false,
  create: (...args) => createVoyage(...args),
} as const satisfies ProviderExtensionConfig<VoyageProviderSettings, ProviderV3, 'voyage'>);

export const extensions = [
  GoogleVertexExtension,
  GoogleVertexAnthropicExtension,
  GoogleVertexMaaSExtension,
  GitHubCopilotExtension,
  BedrockExtension,
  PerplexityExtension,
  MistralExtension,
  HuggingFaceExtension,
  GatewayExtension,
  CerebrasExtension,
  OllamaExtension,
  MinimaxExtension,
  MoonshotExtension,
  AiHubMixExtension,
  NewApiExtension,
  PpioExtension,
  TokenhubExtension,
  DmxapiExtension,
  SiliconExtension,
  ZhipuExtension,
  DoubaoExtension,
  OvmsExtension,
  ModelscopeExtension,
  DashScopeExtension,
  VoyageExtension,
  TogetherAIExtension,
  GroqExtension,
] as const;
