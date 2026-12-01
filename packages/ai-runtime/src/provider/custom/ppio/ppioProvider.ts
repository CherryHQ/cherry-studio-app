import type { EmbeddingModelV3, ImageModelV3, LanguageModelV3, ProviderV3 } from '@ai-sdk/provider';
import type { FetchFunction } from '@ai-sdk/provider-utils';

import { createCompatibleTextModels } from '../createCompatibleProvider';
import { createImageGenerationModel, type ImageGenerationTransport } from '../imageGenerationModel';
import { createPpioTransport, DEFAULT_PPIO_BASE_URL } from './ppioTransport';

export const PPIO_PROVIDER_NAME = 'ppio' as const;

export interface PpioProviderSettings {
  apiKey?: string;
  /** Chat / embedding endpoint (e.g. `https://api.ppinfra.com/v3/openai`). */
  baseURL?: string;
  /** Paintings-side endpoint for the submit/poll transport (legacy default
   * `https://api.ppio.com` — a different host from chat, preserved verbatim
   * from the bespoke painting service). */
  imageBaseURL?: string;
  headers?: Record<string, string>;
  fetch?: FetchFunction;
}

export interface PpioProvider extends ProviderV3 {
  (modelId: string): LanguageModelV3;
  languageModel(modelId: string): LanguageModelV3;
  embeddingModel(modelId: string): EmbeddingModelV3;
  imageModel(modelId: string): ImageModelV3;
}

/**
 * Build the PPIO submit/poll image transport from provider settings. Shared by
 * the provider factory (`createPpioProvider`) and the image-generation job's
 * transport registry (`resolveImageTransport`), so the job handler can rebuild
 * the same transport after a restart from the re-resolved provider settings.
 */
export function buildPpioTransport(settings: PpioProviderSettings): ImageGenerationTransport {
  return createPpioTransport({
    apiKey: settings.apiKey ?? '',
    baseURL: settings.imageBaseURL || DEFAULT_PPIO_BASE_URL,
  });
}

/**
 * Unified PPIO provider — chat, embedding, and image off one `ProviderV3`,
 * mirroring `newapi-provider.ts`. Chat/embedding go through the OpenAI-
 * compatible SDK aimed at `settings.baseURL`; the image model keeps its
 * bespoke submit/poll behavior via `createImageGenerationModel + createPpioTransport`
 * aimed at `settings.imageBaseURL` (defaults to `DEFAULT_PPIO_BASE_URL`).
 */
export function createPpioProvider(settings: PpioProviderSettings = {}): PpioProvider {
  const { baseURL } = settings;
  if (!baseURL) {
    throw new Error(
      'PPIO provider requires a non-empty `baseURL`. An empty value would resolve fetch paths against the renderer process origin (app://, file://) and surface as opaque "Failed to fetch" errors.',
    );
  }

  const models = createCompatibleTextModels(settings, {
    name: PPIO_PROVIDER_NAME,
    baseURL,
    environmentVariableName: 'PPIO_API_KEY',
    description: 'PPIO',
  });

  const transport = buildPpioTransport(settings);

  const provider = (modelId: string) => models.chat(modelId);
  provider.specificationVersion = 'v3' as const;
  provider.languageModel = models.chat;
  provider.embeddingModel = models.embedding;
  provider.imageModel = (modelId: string) =>
    createImageGenerationModel(modelId, { provider: PPIO_PROVIDER_NAME, transport });

  return provider as PpioProvider;
}
