/**
 * Model listing service for Main process (v2 types).
 *
 * Uses Strategy Registry pattern: first matching fetcher wins.
 * All HTTP calls use @ai-sdk/provider-utils for consistent error handling.
 */

import {
  createJsonErrorResponseHandler,
  createJsonResponseHandler,
  getFromApi as aiSdkGetFromApi,
  postJsonToApi,
  withoutTrailingSlash,
  zodSchema,
} from '@ai-sdk/provider-utils';
import type { EndpointType, Model } from '@cherrystudio/universal/data/types/model';
import {
  createUniqueModelId,
  ENDPOINT_TYPE,
  endpointImpliedCapability,
  MODALITY,
  MODEL_CAPABILITY,
} from '@cherrystudio/universal/data/types/model';
import type { Provider } from '@cherrystudio/universal/data/types/provider';
import { deriveModelGroupName, getLowerBaseModelName } from '@cherrystudio/universal/utils/model';
import { getVoiceVendor } from '@cherrystudio/voice-runtime/catalog';
import type { VoiceCapabilityKind, VoiceVendorId } from '@cherrystudio/voice-runtime/contracts';
import { classifyVoiceModel } from '@cherrystudio/voice-runtime/discovery';
import * as z from 'zod';

import {
  defaultHeaders,
  formatApiHost,
  getBaseUrl,
  withoutTrailingApiVersion,
} from '../utils/provider';
import { COPILOT_DEFAULT_HEADERS } from './constants';
import {
  emitProviderRuntimeDiagnostic,
  type ProviderRuntimeDiagnostic,
  type ProviderRuntimeDiagnostics,
} from './diagnostics';
import {
  createVertexModelListRequest,
  DEFAULT_VERTEX_MODEL_PUBLISHERS,
  getVertexModelId,
  getVertexModelPublisher,
  isSupportedVertexPublisherModel,
  type VertexModelListContext,
} from './listModels/vertex';
import {
  AIHubMixModelsResponseSchema,
  AnthropicModelsResponseSchema,
  CommandCodeModelsResponseSchema,
  ComfyuiWorkflowListSchema,
  CopilotModelsResponseSchema,
  ElevenLabsModelsResponseSchema,
  GeminiModelsResponseSchema,
  GitHubModelsResponseSchema,
  LMStudioModelsResponseSchema,
  NewApiModelsResponseSchema,
  OllamaShowResponseSchema,
  OllamaTagsResponseSchema,
  OmlxModelStatusResponseSchema,
  OpenAIModelsResponseSchema,
  OVMSConfigResponseSchema,
  PoeModelsResponseSchema,
  TokenDanceModelsResponseSchema,
  TogetherModelsResponseSchema,
  VercelGatewayModelsResponseSchema,
  VertexPublisherModelsResponseSchema,
} from './listModelsSchemas';
import { getVertexImageModelMetadata, isVertexMaasModelId, isVertexProvider } from './vertex';

// ── Types ──

export type ModelListDiagnostic = ProviderRuntimeDiagnostic;

export interface ModelListContext extends VertexModelListContext {
  appHeaders?: Readonly<Record<string, string>>;
  getCopilotToken?: (headers: Record<string, string>, signal?: AbortSignal) => Promise<string>;
  getRotatedApiKey: (providerId: string) => Promise<string> | string;
  getModelEndpointTypes?: (modelId: string) => readonly EndpointType[] | undefined;
  diagnostics?: ProviderRuntimeDiagnostics;
}

export type ModelListResult = {
  models: Partial<Model>[];
  /** A recovered catalog failure may hide entries, so absence cannot justify removal. */
  isComplete: boolean;
};

type ModelFetcher = {
  match: (provider: Provider) => boolean;
  fetch: (
    provider: Provider,
    context: ModelListContext,
    signal?: AbortSignal,
    options?: { throwOnError?: boolean },
  ) => Promise<Partial<Model>[] | ModelListResult>;
};

function emitDiagnostic(context: ModelListContext, diagnostic: ModelListDiagnostic): void {
  emitProviderRuntimeDiagnostic(context.diagnostics, diagnostic);
}

function reportSkippedModels(
  provider: Provider,
  context: ModelListContext,
  ...responses: { data: unknown[]; skippedModelCount?: number }[]
): void {
  const count = responses.reduce((total, response) => total + (response.skippedModelCount ?? 0), 0);
  if (count > 0) {
    emitDiagnostic(context, {
      code: 'model-list-entries-skipped',
      providerId: provider.id,
      error: new Error(`Skipped ${count} malformed model-list entries`),
    });
  }
}

function handleOptionalModelListFailure<T>(
  error: unknown,
  options: { throwOnError?: boolean } | undefined,
  details: { endpoint: string; providerId: string },
  context: ModelListContext,
): { data: T[]; failed: true } {
  if (options?.throwOnError) {
    throw error;
  }

  return recoverOptionalModelListFailure(error, details, context);
}

function recoverOptionalModelListFailure<T>(
  error: unknown,
  details: { endpoint: string; providerId: string },
  context: ModelListContext,
): { data: T[]; failed: true } {
  emitDiagnostic(context, {
    code: 'optional-model-list-failed',
    ...details,
    error,
  });
  return { data: [], failed: true };
}

// ── API Layer ──

const ApiErrorSchema = z.object({
  error: z
    .object({
      message: z.string().optional(),
      code: z.string().optional(),
    })
    .optional(),
  message: z.string().optional(),
});

type ApiError = z.infer<typeof ApiErrorSchema>;
type OpenAIModelResponseItem = z.infer<typeof OpenAIModelsResponseSchema>['data'][number];
const failedModelListResponse = createJsonErrorResponseHandler({
  errorSchema: zodSchema(ApiErrorSchema),
  errorToMessage: (error: ApiError) => error.error?.message || error.message || 'Unknown error',
});

async function getFromApi<T>({
  url,
  headers,
  responseSchema,
  abortSignal,
}: {
  url: string;
  headers?: Record<string, string>;
  responseSchema: z.ZodType<T>;
  abortSignal?: AbortSignal;
}): Promise<T> {
  const { value } = await aiSdkGetFromApi({
    url,
    headers,
    successfulResponseHandler: createJsonResponseHandler(zodSchema(responseSchema)),
    failedResponseHandler: failedModelListResponse,
    abortSignal,
  });

  return value;
}

/** Build default headers with rotated API key */

function defaultGroup(modelId: string, providerId: string): string {
  return deriveModelGroupName(modelId) ?? providerId;
}

function matchesPreset(provider: Provider, presetId: string): boolean {
  return provider.id === presetId || provider.presetProviderId === presetId;
}

function isOllamaProvider(provider: Provider): boolean {
  return (
    matchesPreset(provider, 'ollama') || provider.defaultChatEndpoint === ENDPOINT_TYPE.OLLAMA_CHAT
  );
}

function isGeminiProvider(provider: Provider): boolean {
  if (isVertexProvider(provider)) return false;
  return (
    matchesPreset(provider, 'gemini') ||
    matchesPreset(provider, 'google') ||
    provider.defaultChatEndpoint === ENDPOINT_TYPE.GOOGLE_GENERATE_CONTENT
  );
}

function isAIGatewayProvider(provider: Provider): boolean {
  return matchesPreset(provider, 'gateway');
}

async function providerHeaders(
  provider: Provider,
  context: ModelListContext,
): Promise<Record<string, string>> {
  return defaultHeaders(provider, await context.getRotatedApiKey(provider.id), context.appHeaders);
}

/** Build a partial v2 Model from API response */
function toModel(apiModelId: string, provider: Provider, extra?: Partial<Model>): Partial<Model> {
  // Mobile uses the API model ID when it rebuilds the persisted route ID during a pull.
  const modelId = apiModelId.replace(/[?#].*$/, '').trim();
  return {
    id: createUniqueModelId(provider.id, modelId),
    providerId: provider.id,
    apiModelId: modelId,
    group: extra?.group || defaultGroup(modelId, provider.id),
    ownedBy: extra?.ownedBy,
    description: extra?.description,
    capabilities: [],
    supportsStreaming: true,
    isEnabled: true,
    isHidden: false,
    ...extra,
    name: extra?.name || modelId,
  };
}

function dedup<T>(items: T[], getId: (item: T) => string | undefined): T[] {
  const seen = new Set<string>();
  return items.filter((item) => {
    const id = getId(item)?.trim();
    if (!id || seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}

function pickPreferredString(values: Array<unknown>): string | undefined {
  for (const value of values) {
    if (typeof value === 'string') {
      const trimmed = value.trim();
      if (trimmed.length > 0) return trimmed;
    }
  }
  return undefined;
}

const ollamaFetcher: ModelFetcher = {
  match: (p) => isOllamaProvider(p),
  fetch: async (provider, context, signal) => {
    const baseUrl = (withoutTrailingSlash(getBaseUrl(provider)) ?? '')
      .replace(/\/v1$/, '')
      .replace(/\/api$/, '');
    const headers = await providerHeaders(provider, context);
    const response = await getFromApi({
      url: `${baseUrl}/api/tags`,
      headers,
      responseSchema: OllamaTagsResponseSchema,
      abortSignal: signal,
    });
    return Promise.all(
      dedup(response.models, (m) => m.name).map(async (m) => {
        const capabilities: Model['capabilities'] = [];
        if (m.capabilities?.includes('thinking')) capabilities.push(MODEL_CAPABILITY.REASONING);
        if (m.capabilities?.includes('tools')) capabilities.push(MODEL_CAPABILITY.FUNCTION_CALL);
        if (m.capabilities?.includes('embedding')) capabilities.push(MODEL_CAPABILITY.EMBEDDING);
        let contextWindow: number | undefined;
        try {
          const { value } = await postJsonToApi({
            url: `${baseUrl}/api/show`,
            headers,
            body: { model: m.name },
            successfulResponseHandler: createJsonResponseHandler(
              zodSchema(OllamaShowResponseSchema),
            ),
            failedResponseHandler: failedModelListResponse,
            abortSignal: signal,
          });
          const architecture = value.model_info?.['general.architecture'];
          const length =
            typeof architecture === 'string'
              ? value.model_info?.[`${architecture}.context_length`]
              : undefined;
          if (typeof length === 'number' && length > 0) contextWindow = length;
        } catch (error) {
          signal?.throwIfAborted();
          recoverOptionalModelListFailure(
            error,
            { providerId: provider.id, endpoint: 'ollama-show' },
            context,
          );
        }
        return toModel(m.name, provider, { ownedBy: 'ollama', capabilities, contextWindow });
      }),
    );
  },
};

const lmStudioFetcher: ModelFetcher = {
  match: (provider) => matchesPreset(provider, 'lmstudio'),
  fetch: async (provider, context, signal) => {
    const root = withoutTrailingApiVersion(
      formatApiHost(getBaseUrl(provider), false).replace(/\/api\/v[01]$/, ''),
    );
    let response: z.infer<typeof LMStudioModelsResponseSchema>;
    try {
      response = await getFromApi({
        url: `${root}/api/v1/models`,
        headers: await providerHeaders(provider, context),
        responseSchema: LMStudioModelsResponseSchema,
        abortSignal: signal,
      });
    } catch (error) {
      signal?.throwIfAborted();
      recoverOptionalModelListFailure(
        error,
        { providerId: provider.id, endpoint: 'lmstudio-native-models' },
        context,
      );
      return {
        models: await listOpenAICompatibleModels(provider, context, formatApiHost(root), signal),
        isComplete: false,
      };
    }
    return dedup(response.models, (m) => m.key).map((m) => {
      const capabilities: Model['capabilities'] = [];
      const isEmbedding = m.type === 'embedding';
      if (isEmbedding) capabilities.push(MODEL_CAPABILITY.EMBEDDING);
      else {
        if (m.capabilities?.trained_for_tool_use) capabilities.push(MODEL_CAPABILITY.FUNCTION_CALL);
        if (m.capabilities?.vision) capabilities.push(MODEL_CAPABILITY.IMAGE_RECOGNITION);
      }
      return toModel(m.key, provider, {
        name: m.display_name || m.key,
        ownedBy: m.publisher ?? undefined,
        ...(isEmbedding ? { endpointTypes: [ENDPOINT_TYPE.OPENAI_EMBEDDINGS] } : {}),
        capabilities,
        contextWindow: m.max_context_length || undefined,
      });
    });
  },
};

const omlxFetcher: ModelFetcher = {
  match: (provider) => matchesPreset(provider, 'omlx'),
  fetch: async (provider, context, signal) => {
    const root = withoutTrailingApiVersion(formatApiHost(getBaseUrl(provider), false));
    const response = await getFromApi({
      url: `${root}/v1/models/status`,
      headers: await providerHeaders(provider, context),
      responseSchema: OmlxModelStatusResponseSchema,
      abortSignal: signal,
    });
    const chatModels = response.models.filter(
      (m) =>
        ['llm', 'vlm', 'markitdown'].some((type) => type === m.model_type) &&
        !m.config_model_type?.startsWith('diffusion') &&
        !m.is_hidden,
    );
    const chat = ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS;
    const endpointTypes = [
      ...new Set([provider.defaultChatEndpoint ?? chat, chat, ENDPOINT_TYPE.ANTHROPIC_MESSAGES]),
    ];
    return dedup(chatModels, (m) => m.id).map((m) =>
      toModel(m.id, provider, {
        name: m.model_alias || m.id,
        ownedBy: 'omlx',
        endpointTypes: m.model_type === 'markitdown' ? [chat] : endpointTypes,
        contextWindow: m.max_context_window || undefined,
        maxOutputTokens: m.max_tokens || undefined,
        ...(m.model_type === 'vlm'
          ? {
              capabilities: [MODEL_CAPABILITY.IMAGE_RECOGNITION],
              inputModalities: [MODALITY.TEXT, MODALITY.IMAGE],
            }
          : {}),
      }),
    );
  },
};

const EXCLUDED_GEMINI_GENERATION_METHODS = ['predictLongRunning', 'bidiGenerateMusic'] as const;

const EXCLUDED_GEMINI_MODEL_KEYWORDS = ['tts'] as const;

function getGeminiModelMetadata(
  model: z.infer<typeof GeminiModelsResponseSchema>['models'][number],
): Partial<Model> | undefined {
  const methods = model.supportedGenerationMethods ?? [];
  const id = (model.name.startsWith('models/') ? model.name.slice(7) : model.name).toLowerCase();
  if (
    EXCLUDED_GEMINI_GENERATION_METHODS.some((method) => methods.includes(method)) ||
    EXCLUDED_GEMINI_MODEL_KEYWORDS.some((keyword) => id.includes(keyword))
  )
    return undefined;
  const voice = toVoiceModelMetadata(classifyVoiceModel('gemini', id, methods));
  if (voice) return voice;
  if (
    ['embedContent', 'batchEmbedContents', 'asyncBatchEmbedContent'].some((method) =>
      methods.includes(method),
    )
  ) {
    return {
      capabilities: [MODEL_CAPABILITY.EMBEDDING],
      outputModalities: [MODALITY.VECTOR],
      supportsStreaming: false,
    };
  }
  if (methods.includes('predict')) {
    return {
      capabilities: [MODEL_CAPABILITY.IMAGE_GENERATION],
      outputModalities: [MODALITY.IMAGE],
      supportsStreaming: false,
    };
  }
  if (
    !methods.length ||
    methods.includes('generateContent') ||
    methods.includes('batchGenerateContent')
  ) {
    return {};
  }
  return undefined;
}

const geminiFetcher: ModelFetcher = {
  match: (p) => isGeminiProvider(p),
  fetch: async (provider, context, signal) => {
    let baseUrl = withoutTrailingSlash(getBaseUrl(provider)) ?? '';
    baseUrl = baseUrl.replace(/\/v1(beta)?$/, '');
    const apiKey = await context.getRotatedApiKey(provider.id);
    // Pass the key via the `x-goog-api-key` header (same as `@ai-sdk/google`'s chat path)
    // instead of the `?key=` query param: on failure `APICallError.url` is logged, which
    // would persist the key into local logs users attach to bug reports.
    const modelsUrl = `${baseUrl}/v1beta/models`;
    const headers = new Headers(context.appHeaders);
    headers.set('x-goog-api-key', apiKey);
    for (const [name, value] of Object.entries(provider.settings?.extraHeaders ?? {})) {
      headers.set(name, value);
    }
    const requestHeaders = Object.fromEntries(headers.entries());
    const models: z.infer<typeof GeminiModelsResponseSchema>['models'] = [];
    const seenTokens = new Set<string>();
    let pageToken: string | undefined;
    do {
      const page = await getFromApi({
        url: pageToken ? `${modelsUrl}?pageToken=${encodeURIComponent(pageToken)}` : modelsUrl,
        headers: requestHeaders,
        responseSchema: GeminiModelsResponseSchema,
        abortSignal: signal,
      });
      models.push(...page.models);
      pageToken = page.nextPageToken;
      if (!pageToken) break;
      if (seenTokens.has(pageToken))
        throw new Error('Gemini model list returned a repeated page token');
      seenTokens.add(pageToken);
    } while (pageToken);
    return dedup(models, (m) => m.name).flatMap((m) => {
      const metadata = getGeminiModelMetadata(m);
      if (!metadata) return [];
      const id = m.name.startsWith('models/') ? m.name.slice(7) : m.name;
      return [
        toModel(id, provider, {
          ...metadata,
          name: m.displayName || id,
          description: m.description,
        }),
      ];
    });
  },
};

/** Vertex AI: paginate `publishers/{publisher}/models` for each default publisher
 *  (google, openai, meta, qwen, deepseek-ai, moonshotai, zai-org), then filter the
 *  union down to model families we actually run. Misconfigured providers and
 *  per-publisher request failures degrade to "no models from this publisher" with
 *  a warn log instead of failing the whole listing. */
const vertexFetcher: ModelFetcher = {
  match: (p) => isVertexProvider(p),
  fetch: async (provider, context, signal, options) => {
    const request = await createVertexModelListRequest(provider, context, {
      throwOnError: options?.throwOnError,
      signal,
    });
    if (!request) return { models: [], isComplete: false };

    type PublisherGroup =
      | z.infer<typeof VertexPublisherModelsResponseSchema>['publisherModels']
      | null;
    let firstPublisherError: unknown;
    const publisherModelGroups = await Promise.all(
      DEFAULT_VERTEX_MODEL_PUBLISHERS.map(async (publisher): Promise<PublisherGroup> => {
        try {
          const publisherModels: z.infer<
            typeof VertexPublisherModelsResponseSchema
          >['publisherModels'] = [];
          let pageToken: string | undefined;
          do {
            const searchParams = new URLSearchParams({
              pageSize: '100',
              listAllVersions: 'true',
            });
            if (pageToken) searchParams.set('pageToken', pageToken);
            const response = await getFromApi({
              url: `${request.baseUrl}/v1beta1/publishers/${publisher}/models?${searchParams.toString()}`,
              headers: request.headers,
              responseSchema: VertexPublisherModelsResponseSchema,
              abortSignal: signal,
            });
            publisherModels.push(...response.publisherModels);
            pageToken = response.nextPageToken;
          } while (pageToken);
          return publisherModels;
        } catch (error) {
          if (firstPublisherError === undefined) {
            firstPublisherError = error;
          }
          emitDiagnostic(context, {
            code: 'vertex-publisher-failed',
            providerId: provider.id,
            publisher,
            error,
          });
          return null;
        }
      }),
    );

    const isComplete = publisherModelGroups.every((group) => group !== null);
    if (options?.throwOnError && !isComplete) {
      if (firstPublisherError instanceof Error) {
        throw firstPublisherError;
      }
      if (firstPublisherError !== undefined) {
        throw new Error(String(firstPublisherError));
      }
      throw new Error('One or more Vertex AI publisher requests failed');
    }

    const publisherModels = publisherModelGroups.filter((g) => g !== null).flat();

    const listedModels = dedup(publisherModels, (model) => model.name).map((model) => {
      const bareId = getVertexModelId(model.name);
      const ownedBy = getVertexModelPublisher(model.name);
      // MaaS models are served over the OpenAI-compatible endpoint, which requires the
      // `{publisher}/{model}` id form even when Google is the publisher. Native Google
      // models (Gemini/Gemma/embeddings) keep their bare id.
      const publisherModelId = `${ownedBy}/${bareId}`;
      const apiModelId = isVertexMaasModelId(publisherModelId) ? publisherModelId : bareId;
      const image = ownedBy === 'google' ? getVertexImageModelMetadata(apiModelId) : undefined;
      return toModel(apiModelId, provider, {
        ...(image && { ...image, endpointTypes: [ENDPOINT_TYPE.GOOGLE_GENERATE_CONTENT] }),
        name: pickPreferredString([model.displayName, bareId]) || bareId,
        description: model.description,
        ownedBy,
      });
    });

    // Match against the bare model name (e.g. `gemini-2.0-flash`, `llama-4-scout-…-maas`), not
    // the `provider::model` unique id nor the publisher-prefixed apiModelId — the support
    // patterns are anchored to the model name and would reject either prefixed form.
    const filteredModels = listedModels.filter((model) => {
      const modelId = model.apiModelId ?? '';
      return (
        isSupportedVertexPublisherModel(modelId) &&
        (model.ownedBy === 'google' || isVertexMaasModelId(modelId))
      );
    });

    return { models: filteredModels, isComplete };
  },
};

const githubFetcher: ModelFetcher = {
  match: (p) => matchesPreset(p, 'github'),
  fetch: async (provider, context, signal) => {
    const headers = await providerHeaders(provider, context);
    const catalogResponse = await getFromApi({
      url: 'https://models.github.ai/catalog/models',
      headers,
      responseSchema: GitHubModelsResponseSchema,
      abortSignal: signal,
    });
    const catalogModels = catalogResponse.map((m) =>
      toModel(m.id, provider, {
        name: m.name || m.id,
        description: pickPreferredString([m.summary, m.description]),
        ownedBy: m.publisher,
      }),
    );
    return dedup(catalogModels, (m) => m.apiModelId);
  },
};

const copilotFetcher: ModelFetcher = {
  match: (p) => matchesPreset(p, 'copilot'),
  fetch: async (provider, context, signal) => {
    const copilotHeaders = new Headers(COPILOT_DEFAULT_HEADERS);
    for (const [name, value] of Object.entries(provider.settings.extraHeaders ?? {})) {
      copilotHeaders.set(name, value);
    }
    // getToken exchanges the stored GitHub OAuth token for a Copilot session token.
    // It must NOT carry the provider's `Authorization: Bearer <apiKey>` (added by
    // defaultHeaders) — GitHub's token endpoint rejects the conflicting header with 401.
    if (!context.getCopilotToken) {
      throw new Error('Copilot model listing requires a token provider');
    }
    const token = await context.getCopilotToken(
      Object.fromEntries(copilotHeaders.entries()),
      signal,
    );
    copilotHeaders.set('Authorization', `Bearer ${token}`);
    const response = await getFromApi({
      url: `${withoutTrailingSlash(getBaseUrl(provider, ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS))}/models`,
      headers: Object.fromEntries(copilotHeaders.entries()),
      responseSchema: CopilotModelsResponseSchema,
      abortSignal: signal,
    });

    const filtered = response.data.filter((m) => {
      const modelId = m.id.toLowerCase();
      return (
        m.policy?.state !== 'disabled' &&
        !/^accounts\/[^/]+\/routers\//.test(modelId) &&
        !/^(tts|whisper|speech)/.test(modelId.split('/').pop() || '')
      );
    });

    return dedup(filtered, (m) => m.id).map((m) =>
      toModel(m.id, provider, { ownedBy: m.owned_by }),
    );
  },
};

const ovmsFetcher: ModelFetcher = {
  match: (p) => matchesPreset(p, 'ovms'),
  fetch: async (provider, context, signal) => {
    // OVMS exposes the servable configuration on v1 even when chat uses v3.
    const baseUrl = formatApiHost(withoutTrailingApiVersion(getBaseUrl(provider)));
    const response = await getFromApi({
      url: `${baseUrl}/config`,
      headers: await providerHeaders(provider, context),
      responseSchema: OVMSConfigResponseSchema,
      abortSignal: signal,
    });
    return dedup(Object.keys(response), (name) => name).map((name) =>
      toModel(name, provider, { ownedBy: 'ovms' }),
    );
  },
};

const comfyuiFetcher: ModelFetcher = {
  match: (provider) => matchesPreset(provider, 'comfyui'),
  fetch: async (provider, context, signal) => {
    const root = formatApiHost(getBaseUrl(provider).replace(/[?#].*$/, ''), false);
    const prefix = 'workflows/';
    const extension = '.json';
    const entries = await getFromApi({
      url: `${root}/v2/userdata?path=workflows`,
      headers: defaultHeaders(provider, '', context.appHeaders),
      responseSchema: ComfyuiWorkflowListSchema,
      abortSignal: signal,
    });
    const workflows = entries.flatMap(({ name, type, path }) => {
      if (type !== 'file' || !name.endsWith(extension)) return [];
      const relativePath = (path ?? name).replace(/^\/+/, '');
      const filename = relativePath.startsWith(prefix)
        ? relativePath.slice(prefix.length)
        : relativePath;
      return [filename.slice(0, -extension.length)];
    });
    const listable = workflows.filter((workflow) => workflow.trim() && !/[?#]/.test(workflow));
    reportSkippedModels(provider, context, {
      data: listable,
      skippedModelCount: workflows.length - listable.length,
    });
    return dedup(listable, (workflow) => workflow).map((workflow) =>
      toModel(workflow, provider, {
        name: workflow.split('/').at(-1),
        ownedBy: 'comfyui',
        capabilities: [MODEL_CAPABILITY.IMAGE_GENERATION],
        endpointTypes: [ENDPOINT_TYPE.OPENAI_IMAGE_GENERATION],
        inputModalities: [MODALITY.TEXT],
        outputModalities: [MODALITY.IMAGE],
        supportsStreaming: false,
      }),
    );
  },
};

const togetherFetcher: ModelFetcher = {
  match: (p) => matchesPreset(p, 'together'),
  fetch: async (provider, context, signal) => {
    const baseUrl = formatApiHost(getBaseUrl(provider));
    const response = await getFromApi({
      url: `${baseUrl}/models`,
      headers: await providerHeaders(provider, context),
      responseSchema: TogetherModelsResponseSchema,
      abortSignal: signal,
    });
    return dedup(response, (m) => m.id).map((m) =>
      toModel(m.id, provider, {
        name: m.display_name || m.id,
        description: m.description,
        ownedBy: m.organization,
      }),
    );
  },
};

type NewApiModelResponseItem = z.infer<typeof NewApiModelsResponseSchema>['data'][number];

const ENDPOINT_TYPE_ALIASES: Record<string, EndpointType> = {
  anthropic: ENDPOINT_TYPE.ANTHROPIC_MESSAGES,
  'anthropic:messages': ENDPOINT_TYPE.ANTHROPIC_MESSAGES,
  embeddings: ENDPOINT_TYPE.OPENAI_EMBEDDINGS,
  gemini: ENDPOINT_TYPE.GOOGLE_GENERATE_CONTENT,
  'gemini:generate-content': ENDPOINT_TYPE.GOOGLE_GENERATE_CONTENT,
  'image-edit': ENDPOINT_TYPE.OPENAI_IMAGE_EDIT,
  'image-generation': ENDPOINT_TYPE.OPENAI_IMAGE_GENERATION,
  'jina-rerank': ENDPOINT_TYPE.JINA_RERANK,
  openai: ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS,
  'openai:chat-completions': ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS,
  'openai:embeddings': ENDPOINT_TYPE.OPENAI_EMBEDDINGS,
  'openai:image-generations': ENDPOINT_TYPE.OPENAI_IMAGE_GENERATION,
  'openai:responses': ENDPOINT_TYPE.OPENAI_RESPONSES,
  'openai-response': ENDPOINT_TYPE.OPENAI_RESPONSES,
  'openai-response-compact': ENDPOINT_TYPE.OPENAI_RESPONSES,
  'openai-video': ENDPOINT_TYPE.OPENAI_VIDEO_GENERATION,
};
const ENDPOINT_TYPE_VALUES = new Set<string>(Object.values(ENDPOINT_TYPE));

function normalizeEndpointTypes(
  values: string[] | null | undefined,
  modelId?: string,
): EndpointType[] | undefined {
  const endpointTypes = dedup(
    (values ?? [])
      .map((value) => {
        const normalized = value.trim().toLowerCase();
        return (
          (Object.hasOwn(ENDPOINT_TYPE_ALIASES, normalized)
            ? ENDPOINT_TYPE_ALIASES[normalized]
            : undefined) ??
          (ENDPOINT_TYPE_VALUES.has(normalized) ? (normalized as EndpointType) : undefined)
        );
      })
      .filter((value): value is EndpointType => Boolean(value)),
    (value) => value,
  );

  // NewAPI can advertise generic chat routes alongside a versioned embedding ID.
  const embedding = ENDPOINT_TYPE.OPENAI_EMBEDDINGS;
  if (
    modelId &&
    /(?:^|[-_.:])embed(?:dings?)?(?:[-_.:]|$)/.test(getLowerBaseModelName(modelId)) &&
    endpointTypes.every(
      (type) => type === embedding || endpointImpliedCapability(type) === undefined,
    )
  ) {
    return [embedding, ...endpointTypes.filter((type) => type !== embedding)];
  }
  if (endpointTypes[0] === embedding) {
    const chat = endpointTypes.find((type) => endpointImpliedCapability(type) === undefined);
    if (chat) return [chat, ...endpointTypes.filter((type) => type !== chat)];
  }
  return endpointTypes.length > 0 ? endpointTypes : undefined;
}

const newApiFetcher: ModelFetcher = {
  match: (p) =>
    p.id === 'new-api' ||
    p.presetProviderId === 'new-api' ||
    p.id === 'cherryin' ||
    p.id === 'aionly',
  fetch: async (provider, context, signal) => {
    const baseUrl = formatApiHost(getBaseUrl(provider));
    const response = await getFromApi({
      url: `${baseUrl}/models`,
      headers: await providerHeaders(provider, context),
      responseSchema: NewApiModelsResponseSchema,
      abortSignal: signal,
    });
    return dedup(response.data, (m) => m.id).map((m: NewApiModelResponseItem) => {
      const endpointTypes = normalizeEndpointTypes(m.supported_endpoint_types, m.id);
      const impliedCapability = endpointImpliedCapability(endpointTypes?.[0]);

      return toModel(m.id, provider, {
        ownedBy: m.owned_by,
        endpointTypes,
        ...(impliedCapability ? { capabilities: [impliedCapability] } : {}),
      });
    });
  },
};

export const tokenDanceFetcher: ModelFetcher = {
  match: (provider) => matchesPreset(provider, 'tokendance'),
  fetch: async (provider, context, signal) => {
    const response = await getFromApi({
      url:
        provider.endpointConfigs?.[ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS]?.modelsApiUrls?.default ??
        `${formatApiHost(getBaseUrl(provider))}/models`,
      headers: await providerHeaders(provider, context),
      responseSchema: TokenDanceModelsResponseSchema,
      abortSignal: signal,
    });
    return dedup(response.data, (m) => m.id).flatMap((m) => {
      const endpointTypes = normalizeEndpointTypes(m.supported_protocols);
      if (!endpointTypes) return [];
      const capability = endpointImpliedCapability(endpointTypes[0]);
      return [
        toModel(m.id, provider, {
          name: m.name || m.id,
          description: m.description,
          contextWindow: m.context_length,
          endpointTypes,
          ...(capability ? { capabilities: [capability] } : {}),
        }),
      ];
    });
  },
};

const openRouterFetcher: ModelFetcher = {
  match: (p) => matchesPreset(p, 'openrouter'),
  fetch: async (provider, context, signal) => {
    const headers = await providerHeaders(provider, context);
    const modelsApiUrls =
      provider.endpointConfigs?.[ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS]?.modelsApiUrls;
    const [modelsResponse, embedModelsResponse, imageModelsResponse, rerankModelsResponse] =
      await Promise.all([
        getFromApi({
          url: modelsApiUrls?.default ?? 'https://openrouter.ai/api/v1/models',
          headers,
          responseSchema: OpenAIModelsResponseSchema,
          abortSignal: signal,
        }),
        getFromApi({
          url: modelsApiUrls?.embedding ?? 'https://openrouter.ai/api/v1/embeddings/models',
          headers,
          responseSchema: OpenAIModelsResponseSchema,
          abortSignal: signal,
        }).catch((error) =>
          recoverOptionalModelListFailure<OpenAIModelResponseItem>(
            error,
            {
              providerId: provider.id,
              endpoint: 'openrouter-embedding-models',
            },
            context,
          ),
        ),
        getFromApi({
          url: modelsApiUrls?.image ?? 'https://openrouter.ai/api/v1/images/models',
          headers,
          responseSchema: OpenAIModelsResponseSchema,
          abortSignal: signal,
        }).catch((error) =>
          recoverOptionalModelListFailure<OpenAIModelResponseItem>(
            error,
            {
              providerId: provider.id,
              endpoint: 'openrouter-image-models',
            },
            context,
          ),
        ),
        getFromApi({
          url:
            modelsApiUrls?.reranker ??
            'https://openrouter.ai/api/v1/models?output_modalities=rerank',
          headers,
          responseSchema: OpenAIModelsResponseSchema,
          abortSignal: signal,
        }).catch((error) =>
          recoverOptionalModelListFailure<OpenAIModelResponseItem>(
            error,
            { providerId: provider.id, endpoint: 'openrouter-reranker-models' },
            context,
          ),
        ),
      ]);
    reportSkippedModels(
      provider,
      context,
      modelsResponse,
      embedModelsResponse,
      imageModelsResponse,
      rerankModelsResponse,
    );
    const imageModelsById = new Map(imageModelsResponse.data.map((model) => [model.id, model]));
    const rerankIds = new Set(rerankModelsResponse.data.map((model) => model.id.trim()));
    const all = [
      ...modelsResponse.data,
      ...embedModelsResponse.data,
      ...imageModelsResponse.data,
      ...rerankModelsResponse.data,
    ];
    const models = dedup(all, (m) => m.id).map((m) => {
      const imageModel = imageModelsById.get(m.id);
      const capabilities: Model['capabilities'] = [];
      if (imageModel) capabilities.push(MODEL_CAPABILITY.IMAGE_GENERATION);
      if (rerankIds.has(m.id.trim())) capabilities.push(MODEL_CAPABILITY.RERANK);
      return toModel(m.id, provider, {
        name: imageModel?.name ?? m.name,
        ownedBy: m.owned_by,
        capabilities,
        ...(imageModel
          ? {
              endpointTypes: [ENDPOINT_TYPE.OPENAI_IMAGE_GENERATION],
            }
          : {}),
      });
    });
    return {
      models,
      isComplete: [embedModelsResponse, imageModelsResponse, rerankModelsResponse].every(
        (response) => !('failed' in response),
      ),
    };
  },
};

const ppioFetcher: ModelFetcher = {
  match: (p) => matchesPreset(p, 'ppio'),
  fetch: async (provider, context, signal, options) => {
    const baseUrl = formatApiHost(getBaseUrl(provider));
    const headers = await providerHeaders(provider, context);
    const [chat, embed, reranker] = await Promise.all([
      getFromApi({
        url: `${baseUrl}/models`,
        headers,
        responseSchema: OpenAIModelsResponseSchema,
        abortSignal: signal,
      }),
      getFromApi({
        url: `${baseUrl}/models?model_type=embedding`,
        headers,
        responseSchema: OpenAIModelsResponseSchema,
        abortSignal: signal,
      }).catch((error) =>
        handleOptionalModelListFailure<OpenAIModelResponseItem>(
          error,
          options,
          {
            providerId: provider.id,
            endpoint: 'ppio-embedding-models',
          },
          context,
        ),
      ),
      getFromApi({
        url: `${baseUrl}/models?model_type=reranker`,
        headers,
        responseSchema: OpenAIModelsResponseSchema,
        abortSignal: signal,
      }).catch((error) =>
        handleOptionalModelListFailure<OpenAIModelResponseItem>(
          error,
          options,
          {
            providerId: provider.id,
            endpoint: 'ppio-reranker-models',
          },
          context,
        ),
      ),
    ]);
    reportSkippedModels(provider, context, chat, embed, reranker);
    const modelsById = new Map<string, Partial<Model>>();
    const mergeModel = (
      model: OpenAIModelResponseItem,
      capability?: (typeof MODEL_CAPABILITY.RERANK)[],
    ) => {
      const id = model.id?.trim();
      if (!id) return;

      const existing = modelsById.get(id);
      if (!existing) {
        modelsById.set(
          id,
          toModel(id, provider, { ownedBy: model.owned_by, capabilities: capability ?? [] }),
        );
        return;
      }

      if (capability) {
        existing.capabilities = Array.from(
          new Set([...(existing.capabilities ?? []), ...capability]),
        );
      }
    };

    for (const model of chat.data) mergeModel(model);
    for (const model of embed.data) mergeModel(model);
    for (const model of reranker.data) mergeModel(model, [MODEL_CAPABILITY.RERANK]);

    return {
      models: Array.from(modelsById.values()),
      isComplete: !('failed' in embed || 'failed' in reranker),
    };
  },
};

const aiHubMixFetcher: ModelFetcher = {
  match: (p) => matchesPreset(p, 'aihubmix'),
  fetch: async (provider, context, signal) => {
    const response = await getFromApi({
      url: `${(withoutTrailingSlash(getBaseUrl(provider)) ?? '').replace(/\/v1$/, '')}/api/v1/models`,
      headers: await providerHeaders(provider, context),
      responseSchema: AIHubMixModelsResponseSchema,
      abortSignal: signal,
    });
    return dedup(response.data, (m) => m.model_id).map((m) =>
      toModel(m.model_id, provider, {
        name: m.model_name || m.model_id,
        description: m.desc,
      }),
    );
  },
};

/** Vercel AI Gateway: hits /v3/ai/config directly with `ai-gateway-protocol-version` header
 *  instead of going through `@ai-sdk/gateway`'s `getAvailableModels()`. The SDK validates the
 *  response against a strict schema that breaks whenever Vercel evolves the registry, so we
 *  parse with `z.looseObject` here to keep listing resilient. Inference still uses the SDK. */
const gatewayFetcher: ModelFetcher = {
  match: (p) => isAIGatewayProvider(p),
  fetch: async (provider, context, signal) => {
    const response = await getFromApi({
      url: `https://ai-gateway.vercel.sh/v3/ai/config`,
      headers: {
        ...(await providerHeaders(provider, context)),
        'ai-gateway-protocol-version': '0.0.1',
      },
      responseSchema: VercelGatewayModelsResponseSchema,
      abortSignal: signal,
    });
    return dedup(response.models, (m) => m.id).map((m) =>
      toModel(m.id, provider, {
        name: m.name || m.id,
        description: m.description,
        ownedBy: m.specification?.provider,
      }),
    );
  },
};

function toVoiceModelMetadata(kinds: readonly VoiceCapabilityKind[]): Partial<Model> | undefined {
  if (kinds.includes('realtime-s2s')) {
    return {
      capabilities: [MODEL_CAPABILITY.REALTIME],
      inputModalities: [MODALITY.AUDIO],
      outputModalities: [MODALITY.AUDIO],
    };
  }
  if (kinds.includes('stt-batch')) {
    return {
      capabilities: [MODEL_CAPABILITY.AUDIO_TRANSCRIPT],
      inputModalities: [MODALITY.AUDIO],
      outputModalities: [MODALITY.TEXT],
      supportsStreaming: false,
    };
  }
  if (kinds.includes('tts-batch') || kinds.includes('tts-stream')) {
    return {
      capabilities: [MODEL_CAPABILITY.AUDIO_GENERATION],
      inputModalities: [MODALITY.TEXT],
      outputModalities: [MODALITY.AUDIO],
      supportsStreaming: kinds.includes('tts-stream'),
    };
  }
  return undefined;
}

function listBuiltinVoiceModels(provider: Provider, vendorId: VoiceVendorId): Partial<Model>[] {
  return getVoiceVendor(vendorId).builtinModels.map((model) =>
    toModel(model.id, provider, { name: model.name, ...toVoiceModelMetadata(model.capabilities) }),
  );
}

// Anthropic authenticates model listing with `x-api-key` + `anthropic-version`, not
// `Authorization: Bearer` — the generic OpenAI fetcher's Bearer header would 401. `/v1/models`
// only returns chat models (no audio/tts), and `limit` maxes at 1000, well above the catalog
// size, so a single page covers it.
const ANTHROPIC_VERSION = '2023-06-01';

const anthropicFetcher: ModelFetcher = {
  match: (p) => matchesPreset(p, 'anthropic'),
  fetch: async (provider, context, signal) => {
    const baseUrl = formatApiHost(getBaseUrl(provider));
    const apiKey = await context.getRotatedApiKey(provider.id);
    const response = await getFromApi({
      url: `${baseUrl}/models?limit=1000`,
      headers: {
        ...context.appHeaders,
        'x-api-key': apiKey,
        'anthropic-version': ANTHROPIC_VERSION,
        ...provider.settings?.extraHeaders,
      },
      responseSchema: AnthropicModelsResponseSchema,
      abortSignal: signal,
    });
    return dedup(response.data, (m) => m.id).map((m) =>
      toModel(m.id, provider, { name: m.display_name || m.id, ownedBy: 'anthropic' }),
    );
  },
};

const jinaFetcher: ModelFetcher = {
  match: (p) => matchesPreset(p, 'jina'),
  fetch: async (provider, context, signal) => {
    const baseUrl = formatApiHost(getBaseUrl(provider));
    const response = await getFromApi({
      url: `${baseUrl}/models`,
      headers: await providerHeaders(provider, context),
      responseSchema: OpenAIModelsResponseSchema,
      abortSignal: signal,
    });
    reportSkippedModels(provider, context, response);
    return dedup(response.data, (m) => m.id).map((m) => {
      const apiModelId = m.id.replace(/^jina-ai\//, '');
      return toModel(apiModelId, provider, { name: m.name || apiModelId, ownedBy: m.owned_by });
    });
  },
};

export const huggingFaceFetcher: ModelFetcher = {
  match: (provider) => matchesPreset(provider, 'huggingface'),
  fetch: (provider, context, signal) => {
    const baseUrl = formatApiHost(getBaseUrl(provider));
    const endpointTypes =
      baseUrl === 'https://router.huggingface.co/v1'
        ? [ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS, ENDPOINT_TYPE.ANTHROPIC_MESSAGES]
        : undefined;
    return listOpenAICompatibleModels(provider, context, baseUrl, signal, endpointTypes);
  },
};

const openAIFetcher: ModelFetcher = {
  match: (p) => matchesPreset(p, 'openai'),
  fetch: async (provider, context, signal) => {
    const baseUrl = formatApiHost(getBaseUrl(provider));
    const response = await getFromApi({
      url: `${baseUrl}/models`,
      headers: await providerHeaders(provider, context),
      responseSchema: OpenAIModelsResponseSchema,
      abortSignal: signal,
    });
    reportSkippedModels(provider, context, response);
    return dedup(response.data, (m) => m.id).flatMap((m) => {
      const voice = toVoiceModelMetadata(classifyVoiceModel('openai', m.id));
      // Chat Completions audio variants and Sora use different serving protocols.
      if (!voice && /audio|sora/i.test(m.id)) return [];
      return [toModel(m.id, provider, { ...voice, ownedBy: m.owned_by })];
    });
  },
};

async function listOpenAICompatibleModels(
  provider: Provider,
  context: ModelListContext,
  baseUrl: string,
  signal?: AbortSignal,
  endpointTypes?: EndpointType[],
  voiceVendor: VoiceVendorId = 'openai-compatible',
): Promise<Partial<Model>[]> {
  const response = await getFromApi({
    url: `${baseUrl}/models`,
    headers: await providerHeaders(provider, context),
    responseSchema: OpenAIModelsResponseSchema,
    abortSignal: signal,
  });
  reportSkippedModels(provider, context, response);
  return dedup(response.data, (m) => m.id).map((m) =>
    toModel(m.id, provider, {
      name: m.name,
      ownedBy: m.owned_by,
      ...(endpointTypes ? { endpointTypes } : {}),
      ...toVoiceModelMetadata(classifyVoiceModel(voiceVendor, m.id)),
    }),
  );
}

const openAICompatibleFetcher: ModelFetcher = {
  match: () => true,
  fetch: (provider, context, signal) =>
    listOpenAICompatibleModels(provider, context, formatApiHost(getBaseUrl(provider)), signal),
};

const volcengineSpeechFetcher: ModelFetcher = {
  match: (provider) => matchesPreset(provider, 'volcengine-speech'),
  fetch: async (provider) => listBuiltinVoiceModels(provider, 'volcengine'),
};

const miniMaxFetcher: ModelFetcher = {
  match: (provider) =>
    matchesPreset(provider, 'minimax') || matchesPreset(provider, 'minimax-global'),
  fetch: async (provider, context, signal) => {
    const baseUrl = formatApiHost(getBaseUrl(provider, ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS));
    const builtin = listBuiltinVoiceModels(provider, 'minimax');
    try {
      const remote = await listOpenAICompatibleModels(
        provider,
        context,
        baseUrl,
        signal,
        undefined,
        'minimax',
      );
      return { models: dedup([...remote, ...builtin], (model) => model.id), isComplete: true };
    } catch (error) {
      signal?.throwIfAborted();
      // Some MiniMax accounts have synthesis access without a model-list route.
      if (
        !(error instanceof Error) ||
        !('statusCode' in error) ||
        (error.statusCode !== 404 && error.statusCode !== 405)
      )
        throw error;
      recoverOptionalModelListFailure(
        error,
        {
          endpoint: `${baseUrl}/models`,
          providerId: provider.id,
        },
        context,
      );
      return { models: builtin, isComplete: false };
    }
  },
};

const elevenLabsFetcher: ModelFetcher = {
  match: (provider) => matchesPreset(provider, 'elevenlabs'),
  fetch: async (provider, context, signal) => {
    const baseUrl = withoutTrailingApiVersion(
      getBaseUrl(provider) || getVoiceVendor('elevenlabs').defaultBaseUrl,
    );
    const apiKey = await context.getRotatedApiKey(provider.id);
    const response = await getFromApi({
      url: `${baseUrl}/v1/models`,
      headers: { ...context.appHeaders, 'xi-api-key': apiKey, ...provider.settings?.extraHeaders },
      responseSchema: ElevenLabsModelsResponseSchema,
      abortSignal: signal,
    });
    return dedup(response, (model) => model.model_id)
      .filter((model) => model.can_do_text_to_speech && !/^scribe/i.test(model.model_id))
      .map((model) =>
        toModel(model.model_id, provider, {
          name: model.name,
          ...toVoiceModelMetadata(['tts-stream', 'tts-batch']),
        }),
      );
  },
};

function resolvePoeEndpointTypes(
  supportedEndpoints: readonly string[] | undefined,
  registered: readonly EndpointType[] | undefined,
): EndpointType[] | undefined {
  if (!supportedEndpoints?.length) {
    return registered?.length ? [...registered] : [ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS];
  }
  const endpoints = [
    ['/v1/messages', ENDPOINT_TYPE.ANTHROPIC_MESSAGES],
    ['/v1/responses', ENDPOINT_TYPE.OPENAI_RESPONSES],
    ['/v1/chat/completions', ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS],
  ] as const;
  const declared = endpoints
    .filter(([path]) => supportedEndpoints.includes(path))
    .map(([, endpoint]) => endpoint);
  const preferred = registered?.filter((endpoint) => declared.some((type) => type === endpoint));
  return preferred?.length ? [...new Set(preferred)] : declared.length ? declared : undefined;
}

const poeFetcher: ModelFetcher = {
  match: (provider) => matchesPreset(provider, 'poe'),
  fetch: async (provider, context, signal) => {
    const response = await getFromApi({
      url: `${formatApiHost(getBaseUrl(provider))}/models`,
      headers: await providerHeaders(provider, context),
      responseSchema: PoeModelsResponseSchema,
      abortSignal: signal,
    });
    reportSkippedModels(provider, context, response);
    return dedup(response.data, (model) => model.id).map((model) =>
      toModel(model.id, provider, {
        name: model.name || model.id,
        ownedBy: model.owned_by,
        endpointTypes: resolvePoeEndpointTypes(
          model.supported_endpoints,
          context.getModelEndpointTypes?.(model.id),
        ),
      }),
    );
  },
};

const COMMAND_CODE_CHAT_ROUTES: Record<string, EndpointType> = {
  messages: ENDPOINT_TYPE.ANTHROPIC_MESSAGES,
  responses: ENDPOINT_TYPE.OPENAI_RESPONSES,
  'chat/completions': ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS,
};

function resolveCommandCodeEndpointTypes(
  advertised: string[] | null | undefined,
  registered: readonly EndpointType[] | undefined,
): EndpointType[] | undefined {
  if (!advertised?.length) {
    return registered?.length ? [...registered] : [ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS];
  }
  const declared = dedup(
    advertised
      .map((route) =>
        route
          .trim()
          .toLowerCase()
          .replace(/^\/(?:v1\/)?|\/+$/g, ''),
      )
      .map((route) =>
        Object.hasOwn(COMMAND_CODE_CHAT_ROUTES, route)
          ? COMMAND_CODE_CHAT_ROUTES[route]
          : undefined,
      )
      .filter((type) => type !== undefined),
    (type) => type,
  );
  const preferred = registered?.filter((type) => declared.includes(type));
  return preferred?.length ? [...new Set(preferred)] : declared.length ? declared : undefined;
}

export const commandCodeFetcher: ModelFetcher = {
  match: (provider) => matchesPreset(provider, 'commandcode'),
  fetch: async (provider, context, signal) => {
    const response = await getFromApi({
      url:
        provider.endpointConfigs?.[ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS]?.modelsApiUrls?.default ??
        `${formatApiHost(getBaseUrl(provider))}/models`,
      headers: await providerHeaders(provider, context),
      responseSchema: CommandCodeModelsResponseSchema,
      abortSignal: signal,
    });
    return dedup(response.data, (m) => m.id).map((m) =>
      toModel(m.id, provider, {
        name: m.name || m.id,
        ownedBy: m.owned_by,
        contextWindow: m.context_length || undefined,
        endpointTypes: resolveCommandCodeEndpointTypes(
          m.supported_endpoints,
          context.getModelEndpointTypes?.(m.id),
        ),
      }),
    );
  },
};

// ── Registry (order matters: first match wins) ──

const fetchers: ModelFetcher[] = [
  aiHubMixFetcher,
  ollamaFetcher,
  lmStudioFetcher,
  omlxFetcher,
  geminiFetcher,
  vertexFetcher,
  githubFetcher,
  copilotFetcher,
  ovmsFetcher,
  comfyuiFetcher,
  togetherFetcher,
  newApiFetcher,
  tokenDanceFetcher,
  openRouterFetcher,
  ppioFetcher,
  gatewayFetcher,
  anthropicFetcher,
  jinaFetcher,
  huggingFaceFetcher,
  openAIFetcher,
  volcengineSpeechFetcher,
  miniMaxFetcher,
  elevenLabsFetcher,
  poeFetcher,
  commandCodeFetcher,
  openAICompatibleFetcher, // always-match fallback, must be last
];

// ── Public API ──

export async function listModels(
  provider: Provider,
  context: ModelListContext,
  abortSignal?: AbortSignal,
  options?: { throwOnError?: boolean },
): Promise<ModelListResult> {
  try {
    const fetcher = fetchers.find((f) => f.match(provider))!;
    const result = await fetcher.fetch(provider, context, abortSignal, options);
    abortSignal?.throwIfAborted();
    return Array.isArray(result) ? { models: result, isComplete: true } : result;
  } catch (error) {
    emitDiagnostic(context, { code: 'model-list-failed', error, providerId: provider.id });
    if (options?.throwOnError) {
      throw error;
    }
    return { models: [], isComplete: false };
  }
}
