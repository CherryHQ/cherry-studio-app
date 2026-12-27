import { normalizeHeaders } from '@ai-sdk/provider-utils';
import type { RuntimeProviderCallEvent, RuntimeProviderCallHandler } from '@cherrystudio/ai-core';
import {
  buildImageProviderOptions,
  isImageTransportDescriptorSupported,
  splitImageParamValues,
} from '@cherrystudio/ai-runtime/image';
import {
  type AppProviderSettingsMap,
  isMinimaxH3ImageModel,
  type ModelListResult,
  type ProviderConfig,
} from '@cherrystudio/ai-runtime/provider';
import type { AiBaseRequest, ListModelsRequest } from '@cherrystudio/ai-runtime/runtime';
import { createAiUsageCaptureContext } from '@cherrystudio/ai-runtime/utils';
import {
  ENDPOINT_TYPE,
  type ImageGenerationMode,
  type ParamValues,
} from '@cherrystudio/provider-registry';
import { fetch as expoFetch } from 'expo/fetch';

import { application } from '@/backend/core/application';
import { BaseService, Injectable, Phase, ServicePhase } from '@/backend/core/lifecycle';
import {
  aiUsageRecordService,
  type AiUsageCaptureContext,
  type AiUsageRecordService,
} from '@/backend/data/services/aiUsageRecord';
import type { ModelService } from '@/backend/data/services/model';
import type { ProviderService } from '@/backend/data/services/provider';
import {
  providerRegistryService,
  type ProviderRegistryService,
} from '@/backend/data/services/providerRegistry';
import { isStaticDownloadedSvg, SVG_MEDIA_TYPE } from '@/backend/services/file/formats/svg';
import { decodeManagedUtf8 } from '@/backend/services/file/text';
import { modelService } from '@/backend/services/providers/modelData';
import { providerService } from '@/backend/services/providers/providerData';
import type { VertexAuthClient } from '@/backend/services/providers/vertex';
import { normalizeAiError } from '@/backend/utils/normalizeAiError';
import { AiRequestError } from '@/shared/contracts/aiFailure';
import { loggerService } from '@/shared/core/logger/LoggerService';
import type { ServingCredentialReceipt } from '@/shared/data/types/aiUsageRecord';
import type { Model, UniqueModelId } from '@/shared/data/types/model';
import { parseUniqueModelId } from '@/shared/data/types/model';
import type { Provider } from '@/shared/data/types/provider';
import type { VideoRequest } from '@/shared/data/types/video';
import { createAiFailure } from '@/shared/utils/createAiFailure';
import { DEV_MOCK_PROVIDER_ID, isDevMockStrictModeEnabled } from '@/shared/utils/devMockProvider';
import { imageMediaTypeFromHeader } from '@/shared/utils/imageFileTypes';
import {
  isSeedream5xTargetModel,
  sanitizeSeedreamImageParams,
  validateSeedreamImageParams,
} from '@/shared/utils/seedreamImageContract';
import { getVideoCapabilities, validateVideoRequest } from '@/shared/utils/videoCapabilities';

import {
  downloadGeneratedImage,
  type GeneratedImageDownloadFailure,
  type GeneratedImageDownloadSettings,
} from './generation/downloadGeneratedImage';
import { listModels as listProviderModels } from './generation/listModels';
import { resolveAiSdkServing } from './generation/providerConfig';
import { createVideoSession } from './generation/video';
import { resolveProviderConnection } from './provider/providerConnection';

// ── Request types ──────────────────────────────────────────────────

export type AiUsageAttribution = Pick<AiUsageCaptureContext, 'source' | 'messageRef'>;
/** Read at call time by callers created before the attributed message exists. */
export type AiUsageAttributionResolver = () => AiUsageAttribution;

/** Image requests accept transport options only; text generation controls have no image meaning. */
export interface AiImageRequest extends Pick<AiBaseRequest, 'apiKeyOverride' | 'requestOptions'> {
  requestTimeoutMs?: number;
  usageAttribution?: AiUsageAttribution;
  inputImages?: string[];
  mask?: string;
  mode: ImageGenerationMode;
  paramValues: ParamValues;
  prompt: string;
  uniqueModelId: UniqueModelId;
}

export interface AiImageResult {
  images: {
    base64: string;
    mediaType: string;
  }[];
  usage?: unknown;
}

export interface AiServiceDependencies {
  aiUsageRecord: Pick<AiUsageRecordService, 'recordInvocation'>;
  model: Pick<ModelService, 'getById'>;
  provider: Pick<
    ProviderService,
    'getAuthConfig' | 'getByProviderId' | 'getRotatedApiKey' | 'resolveApiKey'
  > &
    Partial<Pick<ProviderService, 'listApiKeys'>>;
  providerRegistry: Pick<
    ProviderRegistryService,
    'getImageGenerationSupport' | 'listProviderRegistryModels'
  >;
  vertexAuth: Pick<VertexAuthClient, 'getAccessToken'>;
}

function resolveImageRequestSize(size: string | undefined): string | undefined {
  const trimmed = typeof size === 'string' ? size.trim() : undefined;
  if (!trimmed || trimmed === 'auto') return undefined;

  const pixels = /^(-?\d+)\s*[xX×*]\s*(-?\d+)$/.exec(trimmed);
  if (!pixels) return trimmed;

  const width = Number(pixels[1]);
  const height = Number(pixels[2]);
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width <= 0 || height <= 0) {
    return undefined;
  }
  return `${width}x${height}`;
}

function createCaptureContext(input: {
  provider: Provider;
  model: Model;
  sdkModelId: string;
  credentialReceipt: ServingCredentialReceipt;
  usageAttribution?: AiUsageAttribution;
}): AiUsageCaptureContext {
  return createAiUsageCaptureContext({
    providerId: input.provider.id,
    providerName: input.provider.name,
    modelId: input.sdkModelId,
    modelName: input.model.name,
    pricing: input.model.pricing,
    trustProviderReportedCost: input.provider.apiFeatures.reportsActualCost,
    reportedCostCurrency: input.provider.reportedCostCurrency,
    credentialReceipt: input.credentialReceipt,
    source: input.usageAttribution?.source,
    messageRef: input.usageAttribution?.messageRef,
  });
}

const logger = loggerService.withContext('AiService');

function createProviderCallHandler(
  context: AiUsageCaptureContext,
  recorder: AiServiceDependencies['aiUsageRecord'],
): RuntimeProviderCallHandler {
  return (event: RuntimeProviderCallEvent) => {
    void recorder.recordInvocation({
      requestId: event.requestId,
      context,
      modality: event.modality,
      ...(event.modality === 'image' && event.usage
        ? {
            usage: {
              ...(event.usage.inputTokens !== undefined
                ? { inputTokens: event.usage.inputTokens }
                : {}),
              ...(event.usage.outputTokens !== undefined
                ? { outputTokens: event.usage.outputTokens }
                : {}),
              ...(event.usage.totalTokens !== undefined
                ? { totalTokens: event.usage.totalTokens }
                : {}),
            },
          }
        : {}),
      ...(event.modality === 'image' ? { imageCount: event.imageCount } : {}),
      metrics: event.metrics,
      completedAt: event.completedAt,
    });
  };
}

/**
 * Lifecycle AI service. See `docs/references/ai/core-architecture.md` in desktop.
 *
 * Mobile keeps the desktop service name but does not register IPC handlers
 * or depend on Electron main-process lifecycle services.
 *
 * It declares no `@DependsOn`: the container would inject dependencies as `overrides`. Data
 * collaborators are module singletons, and Vertex authentication is resolved per call.
 */
@Injectable('AiService')
@ServicePhase(Phase.PostReady)
export class AiService extends BaseService {
  /** Every entry is optional so the container can construct this with no arguments. */
  constructor(private readonly overrides: Partial<AiServiceDependencies> = {}) {
    super();
  }

  /**
   * Production defaults, per access. `??` keeps an overridden entry from
   * resolving anything, so a unit test needs no installed host for the services
   * it replaces.
   */
  private get services(): AiServiceDependencies {
    const { overrides } = this;
    return {
      aiUsageRecord: overrides.aiUsageRecord ?? aiUsageRecordService,
      model: overrides.model ?? modelService,
      provider: overrides.provider ?? providerService,
      providerRegistry: overrides.providerRegistry ?? providerRegistryService,
      vertexAuth: overrides.vertexAuth ?? application.get('VertexAuthClient'),
    };
  }

  // ── Model listing ──

  async listModels(request: ListModelsRequest): Promise<ModelListResult> {
    const provider = await this.getProviderForListModels(request);
    const registryModels = this.services.providerRegistry.listProviderRegistryModels({
      presetProviderId: provider.presetProviderId ?? null,
      providerId: provider.id,
    });
    if (provider.modelListSource === 'registry') {
      return { models: registryModels, isComplete: true };
    }
    if (provider.id !== DEV_MOCK_PROVIDER_ID && isDevMockStrictModeEnabled()) {
      throw new Error(`Offline strict dev-mock mode blocks remote model listing: ${provider.id}`);
    }

    return listProviderModels(
      provider,
      {
        getAuthConfig: async (providerId) =>
          (await this.services.provider.getAuthConfig(providerId)) ?? undefined,
        getRotatedApiKey: (providerId) => this.resolveModelListApiKey(providerId),
        getModelEndpointTypes: (modelId) =>
          registryModels.find((model) => (model.apiModelId ?? model.modelId) === modelId)
            ?.endpointTypes,
        getVertexAccessToken: (input, signal) =>
          this.services.vertexAuth.getAccessToken({ ...input, providerId: provider.id }, signal),
        diagnostics: (diagnostic) => {
          logger.warn('Provider model list diagnostic', diagnostic.error as Error, {
            operation: 'provider.list_models',
            code: diagnostic.code,
            providerId: diagnostic.providerId,
          });
        },
      },
      request.requestOptions?.signal,
      { throwOnError: request.throwOnError },
    );
  }

  async openVideoSession(request: VideoRequest, intentId: string) {
    if (isDevMockStrictModeEnabled()) throw new Error('Offline mode blocks video generation');
    const { provider, model } = await this.getProviderAndModel(request);
    const capabilities = getVideoCapabilities(provider, model);
    if (!capabilities || validateVideoRequest(request, capabilities))
      throw new Error('Unsupported video request');
    const connection = resolveProviderConnection(provider, model);
    const key = await this.services.provider.resolveApiKey(provider.id, undefined, {
      affinityKey: intentId,
    });
    const selection = key.apiKeySelection;
    if (selection.attribution === 'unknown') throw new Error('Missing video provider account');
    return {
      ...createVideoSession(request, capabilities.protocol, connection, key.value),
      destination: {
        provider: provider.name,
        model: connection.wireModelId,
        origin: new URL(connection.baseUrl).origin,
        account: [selection.label, selection.masked].filter(Boolean).join(' · '),
      },
    };
  }

  // ── Image generation ──

  async generateImage(request: AiImageRequest): Promise<AiImageResult> {
    const signal = request.requestOptions?.signal;
    signal?.throwIfAborted();
    const { provider, model } = await this.getProviderAndModel(request);
    if (provider.id !== DEV_MOCK_PROVIDER_ID && isDevMockStrictModeEnabled()) {
      throw new Error(
        `Offline strict dev-mock mode blocks real provider image generation: ${model.id}`,
      );
    }
    const registryProviderId = provider.presetProviderId ?? provider.id;
    let paramValues: Record<string, unknown> = request.paramValues;
    if (isSeedream5xTargetModel(model.presetModelId ?? parseUniqueModelId(model.id).modelId)) {
      if (registryProviderId === 'dmxapi') {
        throw new Error(
          'Seedream 5.5 is not supported through DMXAPI pending protocol verification',
        );
      }
      const issue = validateSeedreamImageParams(paramValues);
      if (issue === 'size') {
        throw new Error(
          'Seedream 5.5 size must be 1K, 1.5K, or 2K, or positive integer WxH dimensions with 921600–4624220 pixels and an aspect ratio between 1:16 and 16:1. Use only one size source.',
        );
      }
      if (issue === 'background-format') {
        throw new Error('Seedream 5.5 transparent background requires PNG output');
      }
      paramValues = sanitizeSeedreamImageParams(paramValues);
    }
    const { connection, sdkConfig, credentialReceipt } = await resolveAiSdkServing({
      provider,
      model,
      providerService: this.services.provider,
      apiKeyOverride: request.apiKeyOverride,
      modality: 'image',
      vertexAuth: this.services.vertexAuth,
      signal,
    });
    const { structured, vendorBag } = splitImageParamValues(paramValues);
    const size = resolveImageRequestSize(structured.size);
    const vendorTransport = this.services.providerRegistry.getImageGenerationSupport(
      registryProviderId,
      model.apiModelId ?? model.modelId,
    )?.modes?.[request.mode]?.vendorTransport;
    const modelDescriptor = vendorTransport?.endpoint
      ? { ...vendorTransport, id: sdkConfig.modelId, mode: request.mode }
      : undefined;
    if (!isImageTransportDescriptorSupported(sdkConfig.providerId, modelDescriptor)) {
      throw new Error(
        `Unsupported image generation route for ${registryProviderId}: ${sdkConfig.modelId}`,
      );
    }
    const transportVendorBag = vendorTransport?.endpoint
      ? {
          ...vendorBag,
          modelDescriptor,
        }
      : vendorBag;
    const usesNewApiGemini =
      sdkConfig.providerId === 'newapi' &&
      connection.endpointType === ENDPOINT_TYPE.GOOGLE_GENERATE_CONTENT;
    const wireProviderId = usesNewApiGemini ? 'google' : sdkConfig.providerId;
    const isNanoBanana3Upscale =
      request.mode === 'upscale' && isNanoBanana3ModelId(sdkConfig.modelId);
    const rawImageProviderOptions = buildImageProviderOptions({
      aiSdkProviderId: wireProviderId,
      modelId: sdkConfig.modelId,
      paramValues: { ...paramValues, size },
      provider,
      vendorBag: transportVendorBag,
      requestTimeoutMs: request.requestTimeoutMs,
    });
    const imageProviderOptions = isNanoBanana3Upscale
      ? withNanoBanana3UpscaleTask(rawImageProviderOptions, wireProviderId)
      : rawImageProviderOptions;
    const inputImages = request.inputImages ?? [];
    const hasInputImages = inputImages.length > 0;
    const apiKey =
      'apiKey' in sdkConfig.providerSettings ? sdkConfig.providerSettings.apiKey : undefined;
    const headers = request.requestOptions?.headers
      ? stripUndefinedHeaders(request.requestOptions.headers)
      : undefined;
    const aihubmixResults = new Map<string, GeneratedImageDownloadSettings & { taskId?: string }>();
    const providerSettings = {
      ...sdkConfig.providerSettings,
      ...(hasInputImages ? { fetch: expoFetch } : {}),
      ...(sdkConfig.providerId === 'aihubmix' && {
        onImageTaskResult: (({ apiRoot, authorization, images, taskId }) => {
          const baseURL = new URL(apiRoot);
          const serving = {
            baseURL: baseURL.toString(),
            authPathPrefix: `${baseURL.pathname.replace(/\/$/, '')}/ai/v1/images/`,
            headers: authorization ? { authorization } : undefined,
            taskId,
          };
          for (const image of images) {
            if (typeof image === 'string' && /^https?:\/\//i.test(image)) {
              try {
                aihubmixResults.set(new URL(image).href, serving);
              } catch {
                // The SDK discards malformed result URLs.
              }
            }
          }
        }) satisfies NonNullable<AppProviderSettingsMap['aihubmix']['onImageTaskResult']>,
      }),
    };
    const imageDownloadSettings = resolveImageDownloadSettings(
      sdkConfig,
      usesNewApiGemini,
      headers,
    );
    let downloadFailure: (GeneratedImageDownloadFailure & { taskId?: string }) | undefined;
    const requestProtocol = resolveImageRequestProtocol(
      sdkConfig.providerId,
      connection.endpointType,
      modelDescriptor?.endpoint,
    );
    const configuredHeaders =
      'headers' in sdkConfig.providerSettings ? sdkConfig.providerSettings.headers : {};
    const failureSecrets = [
      apiKey,
      'accessToken' in sdkConfig.providerSettings
        ? sdkConfig.providerSettings.accessToken
        : undefined,
      ...Object.values(configuredHeaders ?? {}),
      ...Object.values(headers ?? {}),
    ].flatMap((value) =>
      typeof value === 'string' && value ? [value, value.replace(/^Bearer\s+/i, '')] : [],
    );

    const failureModel = {
      providerId: provider.id,
      modelId: model.apiModelId ?? model.modelId,
      protocol: requestProtocol,
      stage: 'submit' as const,
    };
    const { generateImage: aiCoreGenerateImage } =
      // eslint-disable-next-line @typescript-eslint/no-require-imports -- lazy heavy AI SDK load
      require('@cherrystudio/ai-core') as typeof import('@cherrystudio/ai-core');
    const result = await aiCoreGenerateImage<AppProviderSettingsMap>(
      sdkConfig.providerId,
      providerSettings as never,
      {
        model: sdkConfig.modelId,
        prompt: hasInputImages
          ? {
              images: inputImages,
              ...(request.mask !== undefined ? { mask: request.mask } : {}),
              ...(isNanoBanana3Upscale ? {} : { text: request.prompt }),
            }
          : request.prompt,
        n: structured.n ?? 1,
        size: size as `${number}x${number}` | undefined,
        aspectRatio: isNanoBanana3Upscale
          ? undefined
          : (structured.aspectRatio as `${number}:${number}` | undefined),
        seed: structured.seed,
        maxRetries:
          sdkConfig.providerId === 'minimax' && isMinimaxH3ImageModel(sdkConfig.modelId)
            ? 0
            : (request.requestOptions?.maxRetries ?? 0),
        abortSignal: signal,
        ...(imageDownloadSettings && {
          experimental_download: (files) =>
            Promise.all(
              files.map(({ url }) => {
                const serving = aihubmixResults.get(url.href);
                return downloadGeneratedImage(
                  url,
                  serving ?? imageDownloadSettings,
                  signal,
                  (failure) => {
                    downloadFailure ??= { ...failure, taskId: serving?.taskId };
                  },
                );
              }),
            ),
        }),
        ...(Object.keys(imageProviderOptions).length > 0 && {
          providerOptions: imageProviderOptions,
        }),
        headers,
        onProviderCallStart: () =>
          createProviderCallHandler(
            createCaptureContext({
              provider,
              model,
              sdkModelId: sdkConfig.modelId,
              credentialReceipt,
              usageAttribution: request.usageAttribution,
            }),
            this.services.aiUsageRecord,
          ),
      },
    ).catch((error: unknown) => {
      signal?.throwIfAborted();
      const cause =
        error instanceof Error && error.name === 'ImageGenerationError'
          ? (error.cause ?? error)
          : error;
      if (isNoImageGeneratedError(cause)) {
        throw createEmptyImageRequestError(
          downloadFailure,
          undefined,
          failureSecrets,
          failureModel,
        );
      }
      throw new AiRequestError(
        createAiFailure(normalizeAiError(cause, failureSecrets, failureModel)),
      );
    });

    signal?.throwIfAborted();
    let rejection: GeneratedImageRejection | undefined;
    const images = result.images.flatMap((image) => {
      const normalized = normalizeGeneratedImage(image);
      if (normalized.ok) return [normalized.image];
      if (normalized.rejection === 'svg' || rejection === undefined) {
        rejection = normalized.rejection;
      }
      return [];
    });
    if (images.length === 0) {
      throw createEmptyImageRequestError(downloadFailure, rejection, failureSecrets, failureModel);
    }
    return {
      images,
      usage: result.usage,
    };
  }

  private async getProviderForListModels(request: ListModelsRequest): Promise<Provider> {
    if (!request.providerId) throw new Error('listModels requires providerId');
    return this.services.provider.getByProviderId(request.providerId);
  }

  private async resolveModelListApiKey(providerId: string): Promise<string> {
    if (!this.services.provider.listApiKeys) {
      return this.services.provider.getRotatedApiKey(providerId);
    }
    const { keys } = await this.services.provider.listApiKeys(providerId, { enabled: true });
    const primaryKey = keys[0]?.key ?? '';
    return (await this.services.provider.resolveApiKey(providerId, primaryKey)).value;
  }

  private async getProviderAndModel(
    request: AiBaseRequest,
  ): Promise<{ provider: Provider; model: Model }> {
    const { uniqueModelId } = request;
    if (!uniqueModelId) throw new Error('AiService requires uniqueModelId');

    const { providerId, modelId } = parseUniqueModelId(uniqueModelId);
    const [provider, model] = await Promise.all([
      this.services.provider.getByProviderId(providerId),
      this.services.model.getById(uniqueModelId),
    ]);
    if (!model) {
      throw new Error(`Cannot resolve model: ${providerId}::${modelId}`);
    }

    return { provider, model };
  }
}

function isNanoBanana3ModelId(modelId: string): boolean {
  return /^(?:google\/|models\/)?(?:gemini-)?nano-banana-3(?:$|-)/i.test(modelId);
}

function withNanoBanana3UpscaleTask(
  providerOptions: ReturnType<typeof buildImageProviderOptions>,
  wireProviderId: string,
): ReturnType<typeof buildImageProviderOptions> {
  const targetKey = wireProviderId === 'google-vertex' ? 'vertex' : 'google';
  const targetOptions = providerOptions[targetKey] ?? {};
  const rawImageConfig = targetOptions.imageConfig;
  const existingImageConfig =
    typeof rawImageConfig === 'object' && rawImageConfig !== null && !Array.isArray(rawImageConfig)
      ? rawImageConfig
      : {};
  const { aspectRatio: _strippedAspectRatio, ...upscaleImageConfig } = existingImageConfig;
  return {
    ...providerOptions,
    [targetKey]: {
      ...targetOptions,
      imageConfig: {
        ...upscaleImageConfig,
        task: 'UPSCALE',
      },
    },
  };
}

const SVG_SNIFF_BYTES = 2048;

function looksLikeSvgBytes(bytes: Uint8Array): boolean {
  if (bytes.length === 0) return false;
  let start =
    bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? 3 : 0;
  while (
    start < bytes.length &&
    (bytes[start] === 0x20 ||
      bytes[start] === 0x09 ||
      bytes[start] === 0x0a ||
      bytes[start] === 0x0d)
  ) {
    start += 1;
  }
  if (start >= bytes.length || bytes[start] !== 0x3c) return false;
  try {
    const { text } = decodeManagedUtf8(bytes.subarray(0, SVG_SNIFF_BYTES), SVG_SNIFF_BYTES);
    return /^<(?:svg[\s/>]|\?xml\b[\s\S]*?<svg[\s/>])/i.test(text.trimStart());
  } catch {
    return false;
  }
}

function isNoImageGeneratedError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'name' in error &&
    (error as { name?: unknown }).name === 'AI_NoImageGeneratedError'
  );
}

type GeneratedImageRejection = 'svg' | 'unsupported';

function normalizeGeneratedImage(image: {
  base64: string;
  mediaType: string;
  uint8Array: Uint8Array;
}):
  | { ok: true; image: { base64: string; mediaType: string } }
  | { ok: false; rejection: GeneratedImageRejection } {
  const declaredMediaType = image.mediaType.split(';', 1)[0].trim().toLowerCase();
  let bytes: Uint8Array;
  try {
    bytes = image.uint8Array;
  } catch {
    // The SDK decodes inline base64 on first access to the bytes.
    return { ok: false, rejection: declaredMediaType === SVG_MEDIA_TYPE ? 'svg' : 'unsupported' };
  }
  const headerMediaType = imageMediaTypeFromHeader(bytes);
  if (headerMediaType) {
    return { ok: true, image: { base64: image.base64, mediaType: headerMediaType } };
  }
  if (declaredMediaType === SVG_MEDIA_TYPE || looksLikeSvgBytes(bytes)) {
    return isStaticDownloadedSvg(bytes)
      ? { ok: true, image: { base64: image.base64, mediaType: SVG_MEDIA_TYPE } }
      : { ok: false, rejection: 'svg' };
  }
  return { ok: false, rejection: 'unsupported' };
}

function createEmptyImageRequestError(
  downloadFailure: (GeneratedImageDownloadFailure & { taskId?: string }) | undefined,
  rejection: GeneratedImageRejection | undefined,
  secrets: readonly string[],
  model: { providerId: string; modelId: string; protocol?: string },
): AiRequestError {
  const error = downloadFailure
    ? { ...downloadFailure, stage: 'download' }
    : {
        message:
          rejection === 'svg'
            ? 'Image validation failed: returned SVG image was rejected as unsafe or invalid'
            : rejection === 'unsupported'
              ? 'Image validation failed: returned data is not a supported image'
              : 'Image response contained no usable image data (missing data[].url, b64_json, base64_json, or output[])',
        code: 'invalid_response',
        stage: 'submit',
      };
  return new AiRequestError(
    createAiFailure(normalizeAiError({ ...error, isRetryable: false }, secrets, model)),
  );
}

function resolveImageRequestProtocol(
  providerId: string,
  endpointType: string | undefined,
  vendorEndpoint?: string,
): string | undefined {
  if (vendorEndpoint) return `${providerId}:${vendorEndpoint}`;
  return endpointType;
}

function resolveImageDownloadSettings(
  { providerId, providerSettings }: ProviderConfig,
  usesNewApiGemini: boolean,
  requestHeaders: Record<string, string> | undefined,
): GeneratedImageDownloadSettings | undefined {
  const { baseURL } = providerSettings;
  if (providerId === 'google' || providerId === 'aihubmix') return { baseURL };
  if (providerId !== 'newapi' && providerId !== 'openai-compatible' && providerId !== 'doubao') {
    return undefined;
  }

  const { apiKey, headers: providerHeaders } = providerSettings as AppProviderSettingsMap[
    | 'newapi'
    | 'openai-compatible'
    | 'doubao'];
  const { authorization, 'x-goog-api-key': googleApiKey } = {
    ...normalizeHeaders({
      ...(apiKey && { Authorization: `Bearer ${apiKey}` }),
      ...providerHeaders,
      ...(usesNewApiGemini && { 'x-goog-api-key': apiKey }),
    }),
    ...normalizeHeaders(requestHeaders),
  };
  return {
    baseURL,
    headers: {
      ...(authorization !== undefined && { authorization }),
      ...(usesNewApiGemini && googleApiKey !== undefined && { 'x-goog-api-key': googleApiKey }),
    },
  };
}

function stripUndefinedHeaders(
  headers: Record<string, string | undefined>,
): Record<string, string> {
  return Object.fromEntries(
    Object.entries(headers).filter((entry): entry is [string, string] => entry[1] !== undefined),
  );
}
