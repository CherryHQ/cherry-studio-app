/**
 * `Provider + Model` -> `ProviderConfig` for `@cherrystudio/ai-core`.
 * Always async because serving credential selection is async.
 */

import {
  formatPrivateKey,
  hasProviderConfig,
  type StringKeys,
} from '@cherrystudio/ai-core/provider';
import {
  type AppProviderId,
  type AppProviderSettingsMap,
  appendDashScopeWebExtractor,
  appProviderIds,
  dmxapiUsesCustomTransport,
  formatApiHost,
  formatOllamaApiHost,
  getBaseUrl,
  isVertexMaasModelId,
  isVertexProvider,
  isWithTrailingSharp,
  normalizeVertexCredentials,
  type ProviderConfig,
  registerProviderExtensions,
  resolveProviderVariant,
  resolveVertexImageModel,
  resolveVertexUrls,
  type ResolvedEndpoint,
  routeToEndpoint,
  shouldAppendProviderApiVersion,
  stripArkUnsupportedIncludes,
  supportsVertexImageEndpoint,
  transformZhipuRequestBody,
  usesArkImageProtocol,
  withoutTrailingApiVersion,
} from '@cherrystudio/ai-runtime/provider';
import type { CherryInProviderSettings } from '@cherrystudio/ai-sdk-provider';
import { ENDPOINT_TYPE } from '@cherrystudio/provider-registry';
import * as Crypto from 'expo-crypto';

import {
  resolveProviderConnection,
  type ResolvedProviderConnection,
} from '@/backend/ai/provider/providerConnection';
import { application } from '@/backend/core/application/Application';
import { findMobileProvider } from '@/backend/data/services/mobileProviderCatalog';
import type {
  ProviderService,
  ResolvedProviderApiKey,
} from '@/backend/data/services/ProviderService';
import type { VertexAuthClient } from '@/backend/services/providers/vertex';
import { CLOUD_PROVIDER_ID, CloudAccessError } from '@/shared/contracts/cloud';
import { ProviderSetupError } from '@/shared/contracts/providers';
import type { ServingCredentialReceipt } from '@/shared/data/types/aiUsageRecord';
import type { EndpointType, Model } from '@/shared/data/types/model';
import type { AuthConfig, Provider } from '@/shared/data/types/provider';
import { resolveEndpointDialect } from '@/shared/data/types/provider';
import { isImageGenerationModel } from '@/shared/utils/modelPurpose';
import { VertexAuthFieldsSchema } from '@/shared/utils/vertexAuth';

// Config dispatch reads the extension registry before Agent construction.
registerProviderExtensions();

const appProviderIdMap = appProviderIds as Record<string, AppProviderId>;

interface BaseConfig {
  baseURL: string;
  apiKey: string;
}

interface ProviderConfigRuntime {
  fetch?: typeof globalThis.fetch;
  getAuthConfig(providerId: string): Promise<AuthConfig | null>;
  resolveApiKey(providerId: string, override?: string): Promise<ResolvedProviderApiKey>;
  getVertexAccessToken?: VertexAuthClient['getAccessToken'];
}

interface BuilderContext {
  actualProvider: Provider;
  model: Model;
  connection: ResolvedProviderConnection;
  baseConfig: BaseConfig;
  modality?: 'image' | 'text';
  endpoint?: string;
  endpointType?: EndpointType;
  aiSdkProviderId: StringKeys<AppProviderSettingsMap>;
  apiKeyOverride?: string;
  runtime: ProviderConfigRuntime;
  sessionId?: string;
}

type ApiKeyBuilderContext = BuilderContext & {
  apiKeySelection: ResolvedProviderApiKey['apiKeySelection'];
};

interface ResolveProviderAiSdkConfigOptions {
  apiKeyOverride?: string;
  modality?: BuilderContext['modality'];
  resolvedConnection?: ResolvedProviderConnection;
  resolvedEndpoint?: ResolvedEndpoint;
  sessionId?: string;
  signal?: AbortSignal;
}

export interface ResolvedProviderAiSdkConfig {
  config: ProviderConfig;
  credentialReceipt: ServingCredentialReceipt;
}

export interface ResolveAiSdkServingInput {
  provider: Provider;
  model: Model;
  providerService: Pick<ProviderService, 'getAuthConfig' | 'resolveApiKey'>;
  apiKeyOverride?: string;
  modality?: BuilderContext['modality'];
  vertexAuth?: Pick<VertexAuthClient, 'getAccessToken'>;
  signal?: AbortSignal;
  /** Pass the connection when the caller already resolved it to validate the request. */
  connection?: ResolvedProviderConnection;
}

export interface ResolvedAiSdkServing {
  connection: ResolvedProviderConnection;
  sdkConfig: ProviderConfig & { modelId: string };
  credentialReceipt: ServingCredentialReceipt;
  requestId: string;
}

/** Applies endpoint-/provider-specific formatting (API version, Ollama/Gemini paths). */
function formatBaseURL(baseURL: string, provider: Provider, endpointType?: EndpointType): string {
  if (!baseURL) return '';

  const appendApiVersion = !isWithTrailingSharp(baseURL);

  // Endpoint-driven formatting
  if (
    endpointType === ENDPOINT_TYPE.OLLAMA_CHAT ||
    endpointType === ENDPOINT_TYPE.OLLAMA_GENERATE
  ) {
    return formatOllamaApiHost(baseURL);
  }
  if (endpointType === ENDPOINT_TYPE.GOOGLE_GENERATE_CONTENT) {
    return formatApiHost(baseURL, appendApiVersion, 'v1beta');
  }

  // Provider-driven formatting (for providers without endpoint type info)
  if (isOllamaProvider(provider)) return formatOllamaApiHost(baseURL);
  if (isGeminiProvider(provider)) return formatApiHost(baseURL, appendApiVersion, 'v1beta');

  // Providers that don't append API version
  if (!shouldAppendProviderApiVersion(provider)) {
    return formatApiHost(baseURL, false);
  }

  return formatApiHost(baseURL, appendApiVersion);
}

// ── SDK Config Building ──

type ProviderConfigBuilder = (ctx: BuilderContext) => ProviderConfig | Promise<ProviderConfig>;

type ResolvedProviderConfigBuild = {
  config: ProviderConfig;
  credentialReceipt: ServingCredentialReceipt;
};

type ConfigBuilderEntry = {
  match: (provider: Provider, aiSdkProviderId: AppProviderId) => boolean;
  build: (ctx: BuilderContext) => Promise<ResolvedProviderConfigBuild>;
};

async function selectApiKey(ctx: BuilderContext): Promise<ApiKeyBuilderContext> {
  const selected = await ctx.runtime.resolveApiKey(ctx.actualProvider.id, ctx.apiKeyOverride);
  return {
    ...ctx,
    baseConfig: { ...ctx.baseConfig, apiKey: selected.value },
    apiKeySelection: selected.apiKeySelection,
  };
}

function withSelectedApiKey(build: ProviderConfigBuilder): ConfigBuilderEntry['build'] {
  return async (ctx) => {
    const selected = await selectApiKey(ctx);
    return {
      config: await build(selected),
      credentialReceipt: selected.apiKeySelection,
    };
  };
}

/**
 * Resolves the connection, credentials, and wire model for one AI SDK request. Text and image
 * requests share nothing else: each capability builds its own parameters from this result.
 */
export async function resolveAiSdkServing({
  provider,
  model,
  providerService,
  apiKeyOverride,
  modality,
  vertexAuth,
  signal,
  connection = resolveProviderConnection(provider, model),
}: ResolveAiSdkServingInput): Promise<ResolvedAiSdkServing> {
  const requestId = Crypto.randomUUID();
  const { config, credentialReceipt } = await resolveProviderAiSdkConfig(
    provider,
    model,
    {
      getAuthConfig: (providerId) => providerService.getAuthConfig(providerId),
      resolveApiKey: (providerId, override) => providerService.resolveApiKey(providerId, override),
      getVertexAccessToken: vertexAuth?.getAccessToken.bind(vertexAuth),
    },
    { apiKeyOverride, modality, resolvedConnection: connection, sessionId: requestId, signal },
  );
  const vertexImage =
    modality === 'image' && isVertexProvider(provider)
      ? resolveVertexImageModel(model.apiModelId ?? model.modelId)
      : undefined;
  const wireModelId = vertexImage?.modelId ?? connection.wireModelId;
  return {
    connection: vertexImage
      ? { ...connection, wireModelId, endpointType: ENDPOINT_TYPE.GOOGLE_GENERATE_CONTENT }
      : connection,
    sdkConfig: { ...config, modelId: wireModelId },
    credentialReceipt,
    requestId,
  };
}

export async function resolveProviderAiSdkConfig(
  provider: Provider,
  model: Model,
  runtime: ProviderConfigRuntime,
  options?: ResolveProviderAiSdkConfigOptions,
): Promise<ResolvedProviderAiSdkConfig> {
  const resolvedConnection =
    options?.resolvedConnection ??
    resolveProviderConnection(provider, model, { resolvedEndpoint: options?.resolvedEndpoint });
  const connection = resolvedConnection;
  const { endpointType, baseUrl } = connection;

  if (options?.modality === 'image' && isVertexProvider(provider)) {
    if (
      !resolveVertexImageModel(model.apiModelId ?? model.modelId) ||
      !supportsVertexImageEndpoint(provider, model.endpointTypes?.[0])
    ) {
      throw new ProviderSetupError('invalid-endpoint');
    }
    const googleBaseUrl =
      provider.endpointConfigs?.[ENDPOINT_TYPE.GOOGLE_GENERATE_CONTENT]?.baseUrl ?? '';
    return buildVertexImageConfig(provider.id, googleBaseUrl, connection.headers, runtime, options);
  }

  if (provider.id === CLOUD_PROVIDER_ID) {
    if (
      endpointType !== ENDPOINT_TYPE.ANTHROPIC_MESSAGES &&
      endpointType !== ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS
    )
      throw new CloudAccessError('not_entitled');
    const settings = {
      apiKey: 'managed-by-cherry-cloud',
      baseURL: `${new URL(baseUrl).origin}/v1`,
      fetch: application.get('CloudRuntime').createModelFetch(connection.wireModelId, 'general'),
    };
    return {
      config:
        endpointType === ENDPOINT_TYPE.ANTHROPIC_MESSAGES
          ? { providerId: 'anthropic', providerSettings: settings }
          : {
              providerId: 'openai-compatible',
              providerSettings: { ...settings, name: CLOUD_PROVIDER_ID, includeUsage: true },
            },
      credentialReceipt: { attribution: 'unknown' },
    };
  }

  const aiSdkProviderId = resolveConnectionAiSdkProviderId(connection);

  const formattedBaseUrl = formatBaseURL(baseUrl, provider, endpointType);
  const { baseURL, endpoint } = routeToEndpoint(formattedBaseUrl);

  const ctx: BuilderContext = {
    actualProvider: provider,
    model,
    connection,
    baseConfig: { baseURL, apiKey: '' },
    modality: options?.modality,
    apiKeyOverride: options?.apiKeyOverride,
    endpoint,
    endpointType,
    aiSdkProviderId,
    runtime,
    sessionId: options?.sessionId,
  };

  const builders: ConfigBuilderEntry[] = [
    { match: (p) => isPreset(p, 'opencode'), build: withSelectedApiKey(buildOpenCodeConfig) },
    { match: (p) => isOllamaProvider(p), build: withSelectedApiKey(buildOllamaConfig) },
    { match: (p) => isAzureOpenAIProvider(p), build: withSelectedApiKey(buildAzureConfig) },
    {
      // QwenCloud's native image transport is independent of the selected text endpoint.
      match: (p) => isPreset(p, 'qwencloud') && isImageGenerationModel(model),
      build: withSelectedApiKey(buildDashScopeConfig),
    },
    {
      match: (p, id) => isPreset(p, 'dashscope') && id === 'openai-compatible',
      build: withSelectedApiKey(buildDashScopeConfig),
    },
    {
      match: (p, id) => isPreset(p, 'zhipu') && id === 'openai-compatible',
      build: withSelectedApiKey((builderContext) => {
        const config = buildOpenAICompatibleConfig(builderContext);
        config.providerSettings.transformRequestBody = transformZhipuRequestBody;
        return config;
      }),
    },
    {
      match: (p, id) => isPreset(p, 'moonshot') && id === 'openai-compatible',
      build: withSelectedApiKey((builderContext) => ({
        providerId: 'moonshot',
        endpoint: builderContext.endpoint,
        providerSettings: {
          ...builderContext.baseConfig,
          ...buildCommonOptions(builderContext),
          includeUsage: resolveEndpointDialect(
            builderContext.actualProvider,
            builderContext.endpointType,
          ).streamOptions,
        },
      })),
    },
    {
      // Ark serves both text-to-image and reference-image edits on POST /images/generations
      // for Doubao OpenAI-wire endpoints and custom Volcengine Ark providers.
      match: (p, id) =>
        isImageRequest(model, options?.modality) &&
        usesArkImageProtocol({ provider: p, aiSdkProviderId: id, baseUrl: baseURL }),
      build: withSelectedApiKey((builderContext) => ({
        providerId: 'doubao',
        endpoint: builderContext.endpoint,
        providerSettings: {
          ...builderContext.baseConfig,
          headers: buildCommonOptions(builderContext).headers,
        },
      })),
    },
    {
      match: (p, id) => (p.presetProviderId ?? p.id) === 'doubao' && id === 'openai',
      build: withSelectedApiKey((builderContext) => {
        const config = buildGenericProviderConfig(builderContext);
        config.providerSettings.fetch = (input: RequestInfo | URL, init?: RequestInit) =>
          (builderContext.runtime.fetch ?? globalThis.fetch)(input, {
            ...init,
            body: stripArkUnsupportedIncludes(init?.body),
          });
        return config;
      }),
    },
    {
      match: (p, id) => isPreset(p, 'dashscope') && id === 'openai',
      build: withSelectedApiKey((builderContext) => {
        const config = buildGenericProviderConfig(builderContext);
        config.providerSettings.fetch = (input: RequestInfo | URL, init?: RequestInit) =>
          (builderContext.runtime.fetch ?? globalThis.fetch)(input, {
            ...init,
            body: appendDashScopeWebExtractor(init?.body),
          });
        return config;
      }),
    },
    {
      match: (p, id) =>
        id === 'openai-compatible' &&
        isImageGenerationModel(model) &&
        (['modelscope', 'ppio', 'silicon', 'ovms', 'tokenhub'].some((providerId) =>
          isPreset(p, providerId),
        ) ||
          (isPreset(p, 'dmxapi') && dmxapiUsesCustomTransport(model.apiModelId ?? model.id))),
      build: withSelectedApiKey((builderContext) => ({
        providerId: (builderContext.actualProvider.presetProviderId ??
          builderContext.actualProvider.id) as
          | 'modelscope'
          | 'ppio'
          | 'silicon'
          | 'ovms'
          | 'tokenhub'
          | 'dmxapi',
        endpoint: builderContext.endpoint,
        providerSettings: {
          ...builderContext.baseConfig,
          headers: { ...builderContext.connection.headers },
        },
      })),
    },
    {
      match: (p, id) =>
        id === 'openai-compatible' && isImageGenerationModel(model) && isPreset(p, 'minimax'),
      build: withSelectedApiKey((builderContext) => ({
        providerId: 'minimax',
        endpoint: builderContext.endpoint,
        providerSettings: {
          ...builderContext.baseConfig,
          headers: { ...builderContext.connection.headers },
        },
      })),
    },
    { match: (p) => isPreset(p, 'cherryin'), build: withSelectedApiKey(buildCherryInConfig) },
    { match: (_, id) => id === 'newapi', build: withSelectedApiKey(buildNewApiConfig) },
    { match: (_, id) => id === 'aihubmix', build: withSelectedApiKey(buildAiHubMixConfig) },
    { match: (_, id) => id === 'dmxapi', build: withSelectedApiKey(buildDmxapiConfig) },
    { match: (_, id) => id === 'gateway', build: withSelectedApiKey(buildGenericProviderConfig) },
    { match: (_, id) => id === 'bedrock', build: buildBedrockConfig },
    {
      match: (_, id) =>
        id === 'google-vertex' || id === 'google-vertex-anthropic' || id === 'google-vertex-maas',
      build: buildVertexConfig,
    },
  ];

  const builder = builders.find((b) => b.match(provider, aiSdkProviderId));
  let resolved: ResolvedProviderConfigBuild;
  if (builder) {
    resolved = await builder.build(ctx);
  } else if (hasProviderConfig(aiSdkProviderId) && aiSdkProviderId !== 'openai-compatible') {
    resolved = await withSelectedApiKey(buildGenericProviderConfig)(ctx);
  } else {
    resolved = await withSelectedApiKey(buildOpenAICompatibleConfig)(ctx);
  }

  resolved.config.providerSettings.fetch ??= runtime.fetch;
  return resolved;
}

function resolveConnectionAiSdkProviderId(
  connection: ResolvedProviderConnection,
): StringKeys<AppProviderSettingsMap> {
  const baseProviderId =
    connection.adapterFamily && connection.adapterFamily in appProviderIdMap
      ? appProviderIdMap[connection.adapterFamily]
      : appProviderIdMap['openai-compatible'];
  return resolveProviderVariant(
    baseProviderId,
    connection.endpointType,
  ) as StringKeys<AppProviderSettingsMap>;
}

// ── Config Builders ──

function buildOpenCodeConfig(ctx: BuilderContext): ProviderConfig {
  const config =
    ctx.aiSdkProviderId === 'openai-compatible'
      ? buildOpenAICompatibleConfig(ctx)
      : buildGenericProviderConfig(ctx);
  const settings = config.providerSettings as { headers?: Record<string, string | undefined> };
  const hasExplicitSession = Object.keys(settings.headers ?? {}).some(
    (name) => name.toLowerCase() === 'x-opencode-session',
  );
  if (ctx.sessionId && !hasExplicitSession) {
    settings.headers = { 'x-opencode-session': ctx.sessionId, ...settings.headers };
  }
  return config;
}

function buildCommonOptions(ctx: BuilderContext) {
  const options: Record<string, any> = {
    headers: { ...ctx.connection.headers },
  };
  if (ctx.aiSdkProviderId === 'openai') {
    options.headers['X-Api-Key'] = ctx.baseConfig.apiKey;
  }
  return options;
}

function mapGatewayEndpointType(
  endpointType: EndpointType | undefined,
): CherryInProviderSettings['endpointType'] {
  if (!endpointType) return undefined;

  switch (endpointType) {
    case ENDPOINT_TYPE.ANTHROPIC_MESSAGES:
      return 'anthropic';
    case ENDPOINT_TYPE.GOOGLE_GENERATE_CONTENT:
      return 'gemini';
    case ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS:
    case ENDPOINT_TYPE.OLLAMA_CHAT:
      return 'openai';
    case ENDPOINT_TYPE.OPENAI_RESPONSES:
      return 'openai-response';
    case ENDPOINT_TYPE.JINA_RERANK:
      return 'jina-rerank';
    default:
      return 'openai';
  }
}

function formatAzureBaseURL(baseURL: string, forAnthropic: boolean): string {
  const normalized = baseURL.replace(/\/v1$/, '').replace(/\/openai$/, '');
  return forAnthropic ? normalized : `${normalized}/openai`;
}

async function buildAzureConfig(
  ctx: BuilderContext,
): Promise<
  ProviderConfig<'azure'> | ProviderConfig<'azure-anthropic'> | ProviderConfig<'azure-responses'>
> {
  const authConfig = await ctx.runtime.getAuthConfig(ctx.actualProvider.id);
  const apiVersion =
    authConfig?.type === 'iam-azure'
      ? authConfig.apiVersion.trim()
      : ctx.actualProvider.settings?.apiVersion?.trim();
  const modelId = ctx.model.modelId;
  const endpointType = ctx.model.endpointTypes?.[0];

  // Azure + Claude model -> azure-anthropic
  if (modelId.startsWith('claude') || endpointType === ENDPOINT_TYPE.ANTHROPIC_MESSAGES) {
    return {
      providerId: 'azure-anthropic',
      endpoint: ctx.endpoint,
      providerSettings: {
        ...ctx.baseConfig,
        baseURL: formatAzureBaseURL(ctx.baseConfig.baseURL, true),
        headers: { ...ctx.connection.headers },
      },
    };
  }

  const isResponsesVariant = ctx.aiSdkProviderId === 'azure-responses';

  const providerSettings: AppProviderSettingsMap['azure'] & {
    apiVersion?: string;
    useDeploymentBasedUrls?: boolean;
  } = {
    ...ctx.baseConfig,
    baseURL: formatAzureBaseURL(ctx.baseConfig.baseURL, false),
    headers: { ...ctx.connection.headers },
  };

  if (apiVersion) {
    providerSettings.apiVersion = apiVersion;
    if (!isResponsesVariant) {
      providerSettings.useDeploymentBasedUrls = true;
    }
  }

  if (isResponsesVariant) {
    return {
      providerId: 'azure-responses',
      endpoint: ctx.endpoint,
      providerSettings,
    };
  }

  return {
    providerId: 'azure',
    endpoint: ctx.endpoint,
    providerSettings,
  };
}

function buildOpenAICompatibleConfig(ctx: BuilderContext): ProviderConfig<'openai-compatible'> {
  const commonOptions = buildCommonOptions(ctx);

  return {
    providerId: 'openai-compatible',
    endpoint: ctx.endpoint,
    providerSettings: {
      ...ctx.baseConfig,
      ...commonOptions,
      name: ctx.actualProvider.id,
      includeUsage: resolveEndpointDialect(ctx.actualProvider, ctx.endpointType).streamOptions,
    },
  };
}

function buildOllamaConfig(ctx: BuilderContext): ProviderConfig<'ollama'> {
  const headers = { ...ctx.connection.headers };
  if (ctx.baseConfig.apiKey) {
    headers.Authorization = `Bearer ${ctx.baseConfig.apiKey}`;
  }

  return {
    providerId: 'ollama',
    endpoint: ctx.endpoint,
    providerSettings: { ...ctx.baseConfig, headers },
  };
}

async function buildBedrockConfig(ctx: BuilderContext): Promise<ResolvedProviderConfigBuild> {
  const authConfig = await ctx.runtime.getAuthConfig(ctx.actualProvider.id);
  const base = { endpoint: ctx.endpoint, providerId: 'bedrock' as const };
  const baseURL = ctx.baseConfig.baseURL || undefined;

  if (authConfig?.type === 'iam-aws') {
    const region = authConfig.region?.trim() || undefined;
    return {
      config: {
        ...base,
        providerSettings: {
          baseURL,
          region,
          ...(authConfig.accessKeyId && { accessKeyId: authConfig.accessKeyId }),
          ...(authConfig.secretAccessKey && { secretAccessKey: authConfig.secretAccessKey }),
        },
      },
      credentialReceipt: { attribution: 'auth', method: 'iam-aws' },
    };
  }

  const selected = await selectApiKey(ctx);
  return {
    config: {
      ...base,
      providerSettings: { ...selected.baseConfig, baseURL },
    },
    credentialReceipt: selected.apiKeySelection,
  };
}

async function buildVertexConfig(ctx: BuilderContext): Promise<ResolvedProviderConfigBuild> {
  const authConfig = await ctx.runtime.getAuthConfig(ctx.actualProvider.id);
  if (authConfig?.type !== 'iam-gcp') {
    throw new Error('VertexAI requires iam-gcp auth configuration.');
  }

  const { credentials, location, project } = authConfig;
  const googleCredentials = credentials as Record<string, unknown> | undefined;
  const { clientEmail, privateKey } = normalizeVertexCredentials(googleCredentials);
  const normalizedCredentials = googleCredentials
    ? {
        ...googleCredentials,
        clientEmail,
        privateKey: formatPrivateKey(privateKey ?? ''),
      }
    : undefined;
  const modelId = ctx.model.apiModelId ?? ctx.model.modelId;
  const isAnthropic =
    ctx.aiSdkProviderId === 'google-vertex-anthropic' || modelId.startsWith('claude');

  let config: ProviderConfig;
  if (!isAnthropic && isVertexMaasModelId(modelId)) {
    config = {
      providerId: 'google-vertex-maas',
      endpoint: ctx.endpoint,
      providerSettings: {
        project,
        location,
        ...(ctx.baseConfig.baseURL && { baseURL: ctx.baseConfig.baseURL }),
        ...(normalizedCredentials && { googleCredentials: normalizedCredentials }),
        headers: { ...ctx.connection.headers },
      },
    };
  } else {
    const baseURL = ctx.baseConfig.baseURL
      ? `${ctx.baseConfig.baseURL}${
          isAnthropic ? '/publishers/anthropic/models' : '/publishers/google'
        }`
      : undefined;
    config = {
      providerId: isAnthropic ? 'google-vertex-anthropic' : 'google-vertex',
      endpoint: ctx.endpoint,
      providerSettings: {
        baseURL,
        project,
        location,
        ...(normalizedCredentials && { googleCredentials: normalizedCredentials }),
      },
    };
  }

  return {
    config,
    credentialReceipt: { attribution: 'auth', method: 'iam-gcp' },
  };
}

async function buildVertexImageConfig(
  providerId: string,
  baseUrl: string,
  headers: Record<string, string>,
  runtime: ProviderConfigRuntime,
  options: ResolveProviderAiSdkConfigOptions,
): Promise<ResolvedProviderConfigBuild> {
  if (options.apiKeyOverride !== undefined) {
    throw new Error(
      'Vertex image generation uses a service account and cannot use an API-key override.',
    );
  }
  const auth = await runtime.getAuthConfig(providerId);
  if (auth?.type !== 'iam-gcp') throw new ProviderSetupError('invalid-service-account');
  const credentials = normalizeVertexCredentials(auth.credentials);
  const fields = VertexAuthFieldsSchema.safeParse({
    project: auth.project,
    location: auth.location,
    clientEmail: credentials.clientEmail,
    privateKey: credentials.privateKey,
  });
  if (!fields.success) throw new ProviderSetupError('invalid-service-account');
  const { project, location, clientEmail, privateKey } = fields.data;
  let resourceUrl: string;
  try {
    ({ resourceUrl } = resolveVertexUrls(baseUrl, project, location));
  } catch {
    throw new ProviderSetupError('invalid-endpoint');
  }
  if (!runtime.getVertexAccessToken) throw new Error('Vertex authentication is unavailable.');
  const accessToken = await runtime.getVertexAccessToken(
    { providerId, projectId: project, serviceAccount: { clientEmail, privateKey } },
    options.signal,
  );
  return {
    config: {
      providerId: 'google-vertex',
      providerSettings: {
        accessToken,
        baseURL: `${resourceUrl}/publishers/google`,
        project,
        location,
        headers,
        fetch: runtime.fetch,
      },
    },
    credentialReceipt: { attribution: 'auth', method: 'iam-gcp' },
  };
}

function buildGenericProviderConfig(ctx: BuilderContext): ProviderConfig {
  const commonOptions = buildCommonOptions(ctx);

  return {
    providerId: ctx.aiSdkProviderId,
    endpoint: ctx.endpoint,
    providerSettings: {
      ...ctx.baseConfig,
      ...commonOptions,
      includeUsage: resolveEndpointDialect(ctx.actualProvider, ctx.endpointType).streamOptions,
    },
  };
}

function buildEndpointBaseURLs(provider: Provider): Partial<Record<EndpointType, string>> {
  const entries = Object.entries(provider.endpointConfigs ?? {}).flatMap(
    ([endpointType, config]) => {
      if (!config?.baseUrl) return [];
      const formatted = formatBaseURL(config.baseUrl, provider, endpointType as EndpointType);
      return [[endpointType, routeToEndpoint(formatted).baseURL] as const];
    },
  );
  return Object.fromEntries(entries);
}

function buildAiHubMixConfig(ctx: BuilderContext): ProviderConfig<'aihubmix'> {
  const primary = ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS;
  const gemini = ENDPOINT_TYPE.GOOGLE_GENERATE_CONTENT;
  const endpointBaseURLs = buildEndpointBaseURLs(ctx.actualProvider);
  const presetEndpoints = findMobileProvider('aihubmix')?.endpointConfigs;
  const chatBaseURL = endpointBaseURLs[primary];
  let { baseURL } = ctx.baseConfig;
  // The primary URL editor leaves the bundled Gemini URL in saved endpoint configs.
  if (
    chatBaseURL &&
    chatBaseURL !== presetEndpoints?.[primary]?.baseUrl &&
    endpointBaseURLs[gemini] &&
    endpointBaseURLs[gemini] === presetEndpoints?.[gemini]?.baseUrl
  ) {
    delete endpointBaseURLs[gemini];
    if (ctx.endpointType === gemini) baseURL = chatBaseURL;
  }

  return {
    providerId: 'aihubmix',
    endpoint: ctx.endpoint,
    providerSettings: {
      ...ctx.baseConfig,
      baseURL,
      endpointBaseURLs,
      headers: { ...ctx.connection.headers },
    },
  };
}

function buildDmxapiConfig(ctx: BuilderContext): ProviderConfig<'dmxapi'> {
  return {
    providerId: 'dmxapi',
    endpoint: ctx.endpoint,
    providerSettings: {
      ...ctx.baseConfig,
      endpointBaseURLs: buildEndpointBaseURLs(ctx.actualProvider),
      headers: { ...ctx.connection.headers },
    },
  };
}

function buildDashScopeConfig(ctx: BuilderContext): ProviderConfig<'dashscope'> {
  const { baseURL: chatBaseURL } = routeToEndpoint(
    formatBaseURL(
      getBaseUrl(ctx.actualProvider, ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS),
      ctx.actualProvider,
      ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS,
    ),
  );
  return {
    providerId: 'dashscope',
    endpoint: ctx.endpoint,
    providerSettings: {
      ...ctx.baseConfig,
      imageBaseURL: chatBaseURL.replace(/\/compatible-mode\/v1$/, ''),
      headers: { ...ctx.connection.headers },
      includeUsage: resolveEndpointDialect(ctx.actualProvider, ctx.endpointType).streamOptions,
    },
  };
}

function buildCherryInConfig(ctx: BuilderContext): ProviderConfig {
  // The published CherryIN SDK guesses the image protocol from the model id.
  if (
    ctx.modality === 'image' &&
    ctx.endpointType === ENDPOINT_TYPE.GOOGLE_GENERATE_CONTENT &&
    isImageGenerationModel(ctx.model)
  ) {
    return {
      providerId: 'google',
      endpoint: ctx.endpoint,
      providerSettings: { ...ctx.baseConfig, headers: { ...ctx.connection.headers } },
    };
  }
  const anthropicBaseURL = formatApiHost(
    getBaseUrl(ctx.actualProvider, ENDPOINT_TYPE.ANTHROPIC_MESSAGES),
  );
  const geminiBaseURL = formatApiHost(
    getBaseUrl(ctx.actualProvider, ENDPOINT_TYPE.GOOGLE_GENERATE_CONTENT),
    true,
    'v1beta',
  );

  return {
    providerId: ctx.aiSdkProviderId,
    endpoint: ctx.endpoint,
    providerSettings: {
      ...ctx.baseConfig,
      anthropicBaseURL,
      endpointType: mapGatewayEndpointType(ctx.endpointType),
      geminiBaseURL,
      headers: { ...ctx.connection.headers },
    },
  };
}

function formatNewApiBaseURL(baseURL: string, endpointType: EndpointType | undefined): string {
  const host = withoutTrailingApiVersion(baseURL);
  return endpointType === ENDPOINT_TYPE.GOOGLE_GENERATE_CONTENT
    ? formatApiHost(host, true, 'v1beta')
    : formatApiHost(host, true);
}

function buildNewApiConfig(ctx: BuilderContext): ProviderConfig<'newapi'> {
  const rawBaseURL =
    ctx.endpointType === ENDPOINT_TYPE.ANTHROPIC_MESSAGES
      ? getBaseUrl(ctx.actualProvider, ctx.endpointType) || ctx.baseConfig.baseURL
      : ctx.baseConfig.baseURL;

  return {
    providerId: 'newapi',
    endpoint: ctx.endpoint,
    providerSettings: {
      ...ctx.baseConfig,
      baseURL: formatNewApiBaseURL(rawBaseURL, ctx.endpointType),
      endpointType: mapGatewayEndpointType(ctx.endpointType),
      headers: { ...ctx.connection.headers },
    },
  };
}

function isPreset(provider: Provider, presetId: string): boolean {
  return provider.id === presetId || provider.presetProviderId === presetId;
}

function isImageRequest(model: Model, modality?: BuilderContext['modality']): boolean {
  return modality === 'image' || (modality === undefined && isImageGenerationModel(model));
}

function isOllamaProvider(provider: Provider): boolean {
  return isPreset(provider, 'ollama') || provider.defaultChatEndpoint === ENDPOINT_TYPE.OLLAMA_CHAT;
}

function isGeminiProvider(provider: Provider): boolean {
  return isPreset(provider, 'gemini') || isPreset(provider, 'google');
}

function isAzureOpenAIProvider(provider: Provider): boolean {
  return provider.authType === 'iam-azure' || isPreset(provider, 'azure-openai');
}
