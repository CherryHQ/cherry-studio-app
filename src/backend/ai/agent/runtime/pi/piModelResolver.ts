import {
  normalizeVertexCredentials,
  resolveVertexUrls,
  shouldAppendProviderApiVersion,
} from '@cherrystudio/ai-runtime/provider';
import {
  createAiUsageCaptureContext,
  resolveReasoningInvocation,
} from '@cherrystudio/ai-runtime/utils';
import {
  ENDPOINT_TYPE,
  isWebSearchEffortUnsupported,
  MODEL_CAPABILITY,
  normalizeModelId,
  type ReasoningWireProfile,
  type EndpointType,
  supportsServerToolFunctionMixing,
} from '@cherrystudio/provider-registry';
import { getLowerBaseModelName, isDeepSeekModel } from '@cherrystudio/universal/utils/model';
import type { FetchFunction, Model as PiModel, ModelThinkingLevel } from '@earendil-works/pi-ai';
import { ANTHROPIC_MODELS } from '@earendil-works/pi-ai/providers/anthropic.models';
import { DEEPSEEK_MODELS } from '@earendil-works/pi-ai/providers/deepseek.models';
import { GOOGLE_VERTEX_MODELS } from '@earendil-works/pi-ai/providers/google-vertex.models';
import { GOOGLE_MODELS } from '@earendil-works/pi-ai/providers/google.models';
import { KIMI_CODING_MODELS } from '@earendil-works/pi-ai/providers/kimi-coding.models';
import { OPENAI_MODELS } from '@earendil-works/pi-ai/providers/openai.models';
import { XAI_MODELS } from '@earendil-works/pi-ai/providers/xai.models';
import { File } from 'expo-file-system';
import { fetch as expoFetch } from 'expo/fetch';

import { createDevMockFetch } from '@/backend/ai/provider/devMockProviderFetch';
import { resolveProviderConnection } from '@/backend/ai/provider/providerConnection';
import { application } from '@/backend/core/application';
import type { ResolvedModelLimitSources } from '@/backend/data/services/model';
import {
  projectRuntimeReasoning,
  providerRegistryService,
} from '@/backend/data/services/providerRegistry';
import { fileContent } from '@/backend/services/file';
import { createDeepseekConnection } from '@/backend/services/providers/deepseekConnection';
import {
  DeepseekDocumentUnavailableError,
  uploadDeepseekDocument,
} from '@/backend/services/providers/deepseekFiles';
import { modelService } from '@/backend/services/providers/modelData';
import { getProviderConfigurationIssue } from '@/backend/services/providers/providerConfiguration';
import { providerService } from '@/backend/services/providers/providerData';
import type { VertexAuthClient } from '@/backend/services/providers/vertex';
import { normalizeKnownEndpointUrl } from '@/backend/utils/normalizeKnownEndpointUrl';
import { CLOUD_PROVIDER_ID } from '@/shared/contracts/cloud';
import { ProviderAccountError } from '@/shared/contracts/providerAccounts';
import { isOpenAiOidcProvider } from '@/shared/data/providerOAuth';
import { FileEntryIdSchema } from '@/shared/data/types/file';
import { createUniqueModelId, type Model } from '@/shared/data/types/model';
import { resolveEndpointDialect } from '@/shared/data/types/provider';
import type { Provider } from '@/shared/data/types/provider';
import {
  DEV_MOCK_PROVIDER_ID,
  isDevMockProviderEnabled,
  isDevMockStrictModeEnabled,
} from '@/shared/utils/devMockProvider';
import { supportsChatImageInput } from '@/shared/utils/modelCapabilities';
import {
  DEFAULT_MODEL_CONTEXT_WINDOW,
  DEFAULT_MODEL_MAX_OUTPUT_TOKENS,
} from '@/shared/utils/modelTokenLimits';

import type {
  RuntimeModel,
  RuntimeModelPreflight,
  RuntimeOptions,
  RuntimeUsageContext,
} from '../types';
import { formatDirectWebFailureGroup } from '../webFailureGroup';
import { bindPiStream, resolvePiApiAdapter, type SupportedPiApi } from './piApiAdapters';
import { withPiApiKeyFallback } from './piApiKeyFallback';
import { withPiDeepseekDsml } from './piDeepseekDsml';
import { withPiDeepseekFiles } from './piDeepseekFiles';
import { requirePiLanguageBinding, resolvePiLanguageBinding } from './piLanguageBinding';
import type { PiModelLimitSource, PiModelResolution, PiRuntimeDependencies } from './piModelTypes';
import { assertPiNonStreamingSupported } from './piNonStreamingFetch';
import {
  endpointForPiApi,
  requireOAuthEndpoint,
  resolveOAuthPiModel,
  type ResolvedPiOAuth,
} from './piOAuthModels';
import {
  DEFAULT_ANTHROPIC_MAX_OUTPUT_TOKENS,
  positiveTokenCount,
  resolvePiOutputPolicy,
} from './piOutputReservation';
import { withPiReasoningFallback } from './piReasoningFallback';
import type { ReadPiResponsesPdf } from './piResponsesFiles';
import { withPiStreamIdleTimeout } from './piStreamIdleTimeout';
import type { PiNativeWebTools, PiWebDialect } from './piWebTools';
import { withSessionRenewal } from './withSessionRenewal';

/** Reopen only the attached revision. Keep bytes out of the persisted Pi messages. */
const readPiResponsesPdf: ReadPiResponsesPdf = async (reference, maxLength, signal) => {
  const id = FileEntryIdSchema.parse(reference.fileEntryId);
  signal?.throwIfAborted();
  const source = await fileContent.resolve(id);
  signal?.throwIfAborted();
  if (
    !source ||
    source.entry.mediaType !== 'application/pdf' ||
    (reference.revision !== undefined && source.entry.updatedAt !== reference.revision)
  ) {
    return undefined;
  }
  const file = new File(source.uri);
  if (!file.exists || !file.size || Math.ceil(file.size / 3) * 4 > maxLength) return undefined;
  let data: string;
  try {
    data = await file.base64();
  } catch {
    signal?.throwIfAborted();
    return undefined;
  }
  signal?.throwIfAborted();
  const current = await fileContent.resolve(id);
  signal?.throwIfAborted();
  return current?.entry.updatedAt === source.entry.updatedAt ? data : undefined;
};

type PiApiAdapter = ReturnType<typeof resolvePiApiAdapter>;

class PiModelResolutionError extends Error {
  readonly retryable = false;

  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'PiModelResolutionError';
  }
}

function usesAdaptiveAnthropicWire(profile: ReasoningWireProfile): boolean {
  if (profile.disabled) return false;
  let hasAdaptiveThinking = false;
  for (const mode of [profile.default, profile.auto, profile.effort, profile.off]) {
    for (const { target, value } of mode?.operations ?? []) {
      if (target === 'thinking.budgetTokens') return false;
      if (target !== 'thinking.type' || value.source !== 'literal') continue;
      if (value.value === 'enabled') return false;
      if (value.value === 'adaptive' || value.value === 'between_tools') {
        hasAdaptiveThinking = true;
      }
    }
  }
  return hasAdaptiveThinking;
}

export function createPiModelResolver(
  accounts?: {
    resolveAuth(provider: Provider, signal?: AbortSignal): Promise<ResolvedPiOAuth | undefined>;
    getAccessToken?(
      provider: Provider,
      signal?: AbortSignal,
      rejectedToken?: string,
    ): Promise<string | undefined>;
  },
  vertexAuth?: Pick<VertexAuthClient, 'getAccessToken'>,
): PiRuntimeDependencies {
  return {
    async preflightModel(runtimeModel): Promise<RuntimeModelPreflight> {
      return (await resolveConfiguredPiModel(runtimeModel)).preflight;
    },
    async nativeWebTools(runtimeModel, runtimeOptions) {
      const { adapter, connection, limitSources, model, preflight, provider } =
        await resolveConfiguredPiModel(runtimeModel);
      const oauth = await accounts?.resolveAuth(provider);
      if (oauth && !OFFICIAL_API_ACCOUNTS.has(oauth.id)) return NO_NATIVE_WEB_TOOLS;
      const policy = resolvePiOutputPolicy({
        api: adapter.api,
        configuredMaxOutputTokens: preflight.configuredMaxOutputTokens,
        maxOutputTokensSource: limitSources.maxOutputTokens,
        configuredContextWindow: preflight.configuredContextWindow,
        requestedMaxTokens: runtimeOptions.maxOutputTokens,
        isOpenRouter: isOpenRouterConnection(provider, connection.baseUrl),
      });
      return resolveNativeWebTools({
        adapter,
        connection,
        maxTokens: policy.mode === 'limit' ? policy.maxTokens : undefined,
        model,
        provider,
        runtimeOptions,
      });
    },
    async resolveModel(
      runtimeModel,
      runtimeOptions,
      sessionId,
      apiKeyOverride,
      signal,
      cloudUse = 'agent',
    ): Promise<PiModelResolution> {
      const {
        adapter: configuredAdapter,
        connection,
        isDevMock,
        limitSources,
        model,
        preflight,
        provider,
      } = await resolveConfiguredPiModel(runtimeModel);

      let vertex:
        | { accessToken: string; baseUrl: string; projectId: string; location: string }
        | undefined;
      if (provider.authType === 'iam-gcp') {
        if (apiKeyOverride !== undefined) {
          throw new PiModelResolutionError(
            'invalid_credentials',
            'Vertex uses a service account, not an API-key override.',
          );
        }
        const auth = await providerService.getAuthConfig(provider.id);
        if (auth?.type !== 'iam-gcp' || getProviderConfigurationIssue(provider, [], auth)) {
          throw new PiModelResolutionError(
            'invalid_credentials',
            'Vertex service-account configuration is incomplete or invalid.',
          );
        }
        const { privateKey, clientEmail } = normalizeVertexCredentials(auth.credentials);
        const projectId = auth.project.trim();
        const location = auth.location.trim();
        const urls = resolveVertexUrls(connection.baseUrl, projectId, location);
        const accessToken = await (
          vertexAuth ?? application.get('VertexAuthClient')
        ).getAccessToken(
          {
            providerId: provider.id,
            projectId,
            serviceAccount: { privateKey: privateKey!, clientEmail: clientEmail! },
          },
          signal,
        );
        vertex = {
          accessToken,
          baseUrl: configuredAdapter.api === 'anthropic-messages' ? urls.apiUrl : urls.resourceUrl,
          projectId,
          location,
        };
      }
      const oauth =
        !vertex && apiKeyOverride === undefined
          ? await accounts?.resolveAuth(provider, signal)
          : undefined;
      const sessionToken =
        isOpenAiOidcProvider(provider) && apiKeyOverride === undefined
          ? await accounts?.getAccessToken?.(provider, signal)
          : undefined;
      if (oauth) requireOAuthEndpoint(provider, oauth.id, connection.baseUrl);
      const oauthModel = oauth
        ? await resolveOAuthPiModel(oauth, connection.wireModelId)
        : undefined;
      if (
        !vertex &&
        !oauth &&
        !sessionToken &&
        provider.authMethods?.includes('oauth') &&
        !provider.authMethods.includes('api-key')
      ) {
        throw new ProviderAccountError('authorization', { detail: 'not_signed_in' });
      }
      const adapter = oauthModel
        ? resolvePiApiAdapter(
            endpointForPiApi(oauthModel.api),
            oauthModel.api === 'openai-codex-responses' ? 'openai-codex' : undefined,
          )
        : configuredAdapter;

      const shouldStream = provider.id === CLOUD_PROVIDER_ID || model.supportsStreaming !== false;
      // Reject before credential selection or constructing the key-fallback stream.
      if (!shouldStream) assertPiNonStreamingSupported(adapter.api, adapter.supportsCustomFetch);

      const selectedApiKey = vertex
        ? {
            value: '',
            apiKeySelection: { attribution: 'auth' as const, method: 'iam-gcp' as const },
          }
        : oauth
          ? { value: oauth.auth.apiKey ?? '', apiKeySelection: { attribution: 'unknown' as const } }
          : sessionToken
            ? { value: sessionToken, apiKeySelection: { attribution: 'unknown' as const } }
            : await providerService.resolveApiKey(provider.id, apiKeyOverride, {
                affinityKey: sessionId,
              });
      if (!vertex && !oauth && !provider.authOptional && !selectedApiKey.value.trim()) {
        throw new PiModelResolutionError(
          'invalid_api_key',
          'Pi Runtime requires an API key from the selected provider.',
        );
      }

      let azureApiVersion: string | undefined;
      if (adapter.api === 'azure-openai-responses') {
        const authConfig = await providerService.getAuthConfig(provider.id);
        const configuredVersion =
          authConfig?.type === 'iam-azure' ? authConfig.apiVersion : provider.settings.apiVersion;
        azureApiVersion = configuredVersion?.trim() || undefined;
      }

      const modelId = connection.wireModelId;
      const isOpenRouter = isOpenRouterConnection(provider, connection.baseUrl);
      const headers = { ...connection.headers };
      const deepseekFiles =
        provider.authType === 'api-key' &&
        provider.id === 'deepseek' &&
        modelId === 'deepseek-flash' &&
        application.get('PreferenceService').readCached('file.document_parser.mode') === 'deepseek';
      if (deepseekFiles && adapter.api === 'anthropic-messages') {
        const existing = Object.keys(headers).find(
          (name) => name.toLowerCase() === 'anthropic-beta',
        );
        const betas = existing ? headers[existing] : '';
        if (existing) delete headers[existing];
        headers['anthropic-beta'] = [
          ...new Set([...betas.split(',').filter(Boolean), 'files-api-2025-04-14']),
        ].join(',');
      }
      if (vertex || sessionToken) {
        for (const name of Object.keys(headers)) {
          if (adapter.authHeaderNames.includes(name.toLowerCase())) delete headers[name];
        }
      }
      if (oauth) {
        for (const name of Object.keys(headers)) {
          if (['authorization', 'x-api-key', 'api-key'].includes(name.toLowerCase()))
            delete headers[name];
        }
        for (const [name, value] of Object.entries({
          ...oauthModel?.headers,
          ...oauth.auth.headers,
        })) {
          for (const existing of Object.keys(headers)) {
            if (existing.toLowerCase() === name.toLowerCase()) delete headers[existing];
          }
          if (value !== null) headers[name] = value;
        }
      }
      if (
        (provider.id === 'opencode' || provider.presetProviderId === 'opencode') &&
        !Object.keys(headers).some((name) => name.toLowerCase() === 'x-opencode-session')
      ) {
        headers['x-opencode-session'] = sessionId;
      }
      const effectiveEndpointType = oauthModel
        ? endpointForPiApi(adapter.api)
        : connection.endpointType;
      const reasoningProfile = providerRegistryService.resolveReasoningProfile(
        provider,
        model,
        effectiveEndpointType,
      );
      const invocationModel = reasoningProfile.support
        ? {
            ...model,
            reasoning: projectRuntimeReasoning(reasoningProfile.support, reasoningProfile.wire),
          }
        : model;
      const forceAdaptiveThinking =
        !vertex &&
        !oauth &&
        (provider.id === '302ai' || provider.presetProviderId === '302ai') &&
        modelId === 'claude-fable-5-2' &&
        adapter.api === 'anthropic-messages' &&
        usesAdaptiveAnthropicWire(reasoningProfile.wire);
      const catalogCompat =
        !vertex && !oauth
          ? officialModelCompat(connection.baseUrl, modelId, adapter.api)
          : undefined;
      const googleCompat =
        !oauth && (adapter.api === 'google-generative-ai' || adapter.api === 'google-vertex')
          ? googleModelCompat(modelId, adapter.api)
          : undefined;
      const localMaxOutputTokens = positiveTokenCount(model.maxOutputTokens);
      const oauthMaxOutputTokens = positiveTokenCount(oauthModel?.maxTokens);
      const configuredMaxOutputTokens =
        localMaxOutputTokens === undefined
          ? oauthMaxOutputTokens
          : oauthMaxOutputTokens === undefined
            ? localMaxOutputTokens
            : Math.min(localMaxOutputTokens, oauthMaxOutputTokens);
      const maxOutputTokensSource: PiModelLimitSource =
        configuredMaxOutputTokens === undefined
          ? 'unknown'
          : localMaxOutputTokens !== undefined &&
              (oauthMaxOutputTokens === undefined ||
                localMaxOutputTokens <= oauthMaxOutputTokens) &&
              limitSources.maxOutputTokens === 'configured'
            ? 'configured'
            : 'catalog';
      const localContextWindow = positiveTokenCount(model.contextWindow);
      const oauthContextWindow = positiveTokenCount(oauthModel?.contextWindow);
      const configuredContextWindow = oauthContextWindow ?? localContextWindow;
      const contextWindowSource: PiModelLimitSource =
        oauthContextWindow !== undefined
          ? 'catalog'
          : localContextWindow !== undefined
            ? limitSources.contextWindow
            : 'unknown';
      const fallbackPiMaxTokens =
        adapter.api === 'anthropic-messages'
          ? DEFAULT_ANTHROPIC_MAX_OUTPUT_TOKENS
          : preflight.maxOutputTokens;
      const configuredPiModel: PiModel<SupportedPiApi> = {
        api: adapter.api,
        baseUrl: adapter.formatBaseUrl(
          vertex?.baseUrl ?? connection.baseUrl.trim(),
          shouldAppendProviderApiVersion(provider),
        ),
        ...(adapter.api === 'openai-completions' || adapter.api === 'openai-responses'
          ? {
              compat: {
                ...(adapter.api === 'openai-completions'
                  ? {
                      maxTokensField:
                        connection.adapterFamily === 'openai' || isOpenAIReasoningModelId(modelId)
                          ? ('max_completion_tokens' as const)
                          : ('max_tokens' as const),
                      supportsStore: connection.adapterFamily === 'openai',
                      supportsStrictMode: connection.adapterFamily === 'openai',
                    }
                  : {}),
                ...catalogCompat,
                ...(isProviderHost(connection.baseUrl, 'api.deepseek.com') &&
                (modelId === 'deepseek-flash' || modelId === 'deepseek-v4-flash')
                  ? { supportsMidConvoSystemMessages: true }
                  : {}),
                supportsDeveloperRole: false,
                ...(adapter.api === 'openai-completions'
                  ? {
                      ...(!isOpenRouter &&
                      (isDeepSeekModel(model) || isDeepSeekModel({ ...model, modelId }))
                        ? { requiresReasoningContentOnAssistantMessages: true }
                        : {}),
                      ...(isOpenRouter
                        ? {
                            ...(modelId.startsWith('anthropic/')
                              ? { cacheControlFormat: 'anthropic' as const }
                              : {}),
                            sendSessionAffinityHeaders: true,
                            sessionAffinityFormat: 'openrouter' as const,
                          }
                        : {}),
                      supportsUsageInStreaming: resolveEndpointDialect(
                        provider,
                        connection.endpointType,
                      ).streamOptions,
                    }
                  : {}),
              },
            }
          : catalogCompat || googleCompat || forceAdaptiveThinking
            ? {
                compat: {
                  ...catalogCompat,
                  ...googleCompat,
                  ...(forceAdaptiveThinking ? { forceAdaptiveThinking: true } : {}),
                },
              }
            : {}),
        contextWindow: preflight.contextWindow,
        cost: { cacheRead: 0, cacheWrite: 0, input: 0, output: 0 },
        headers,
        id: vertex ? modelId.replace(/^(?:google|anthropic)\//, '') : modelId,
        input: preflight.inputModalities,
        maxTokens: configuredMaxOutputTokens ?? fallbackPiMaxTokens,
        name: model.name,
        provider: oauth?.id ?? provider.id,
        reasoning: invocationModel.reasoning !== undefined,
      };
      const piModel: PiModel<SupportedPiApi> = oauthModel
        ? {
            ...oauthModel,
            compat: {
              ...oauthModel.compat,
              ...(oauthModel.api === 'openai-completions' || oauthModel.api === 'openai-responses'
                ? { supportsDeveloperRole: false }
                : {}),
            },
            ...(invocationModel.reasoning?.selectableEfforts.includes('ultra')
              ? { thinkingLevelMap: { ...oauthModel.thinkingLevelMap, ultra: 'ultra' } }
              : {}),
            baseUrl: oauth?.auth.baseUrl ?? oauthModel.baseUrl,
            headers,
            maxTokens: configuredMaxOutputTokens ?? oauthModel.maxTokens,
          }
        : configuredPiModel;
      if (!shouldStream && piModel.api === 'openai-completions') {
        // Finite third-party completions may omit finish_reason. Let Pi derive toolUse/stop
        // in that case; a provided finish reason still takes precedence.
        piModel.compat = { ...piModel.compat, supportsFinishReason: false };
      }
      const outputLimits = {
        configuredContextWindow,
        contextWindowSource,
        configuredMaxOutputTokens,
        maxOutputTokensSource,
        isOpenRouter,
        defaultRequestedMaxTokens: positiveTokenCount(runtimeOptions.maxOutputTokens),
      };
      const defaultOutputPolicy = resolvePiOutputPolicy({
        api: adapter.api,
        configuredMaxOutputTokens,
        maxOutputTokensSource,
        configuredContextWindow,
        requestedMaxTokens: runtimeOptions.maxOutputTokens,
        isOpenRouter,
      });
      const serviceTier = resolvePiServiceTier(
        provider,
        model,
        adapter.api,
        oauthModel ? endpointForPiApi(adapter.api) : connection.endpointType,
      );
      const providerFetch = expoFetch as unknown as FetchFunction;
      const streamBinding: Parameters<typeof bindPiStream>[1] = {
        shouldStream,
        apiKey: vertex
          ? undefined
          : oauth
            ? oauth.auth.apiKey
            : selectedApiKey.value.trim()
              ? selectedApiKey.value
              : '',
        accessToken: vertex?.accessToken,
        ...(vertex && adapter.api === 'anthropic-messages'
          ? { vertex: { projectId: vertex.projectId, location: vertex.location } }
          : {}),
        cacheRetention: provider.settings.cacheControl?.enabled === false ? 'none' : 'short',
        sessionId,
        isCloudGateway: provider.id === CLOUD_PROVIDER_ID,
        fetch: (provider.id === CLOUD_PROVIDER_ID
          ? application.get('CloudRuntime').createModelFetch(modelId, cloudUse)
          : isDevMock
            ? createDevMockFetch()
            : sessionToken
              ? withSessionRenewal(providerFetch, sessionToken, async (rejected) => {
                  const renewed = await accounts?.getAccessToken?.(provider, signal, rejected);
                  if (renewed) redactionValues.push(renewed, `Bearer ${renewed}`);
                  return renewed;
                })
              : providerFetch) as unknown as FetchFunction,
        headers,
        maxRetries: 0,
        ...(defaultOutputPolicy.mode === 'limit'
          ? { maxTokens: defaultOutputPolicy.maxTokens }
          : {}),
        outputLimits,
        ...serviceTier,
        providerId: provider.presetProviderId ?? provider.id,
        ...(supportsPiInlinePdf(adapter.api, model)
          ? { readResponsesPdf: readPiResponsesPdf }
          : {}),
        requestParameters: oauthModel
          ? undefined
          : {
              model: invocationModel,
              ...serviceTier,
              providerId: provider.presetProviderId ?? provider.id,
              profile: reasoningProfile.wire,
              selection: runtimeOptions.reasoningEffort,
              summary:
                typeof provider.settings.summaryText === 'string'
                  ? provider.settings.summaryText
                  : undefined,
            },
        temperature:
          adapter.api === 'openai-codex-responses' ? undefined : runtimeOptions.temperature,
        azureApiVersion,
      };
      const bindProviderStream = (
        bound: Awaited<ReturnType<typeof bindPiStream>>,
        apiKey: string,
      ) => {
        const stream = withPiReasoningFallback(bound, provider.id);
        if (!deepseekFiles) return stream;
        const auth = Object.entries(headers).find(
          ([name]) => name.toLowerCase() === 'authorization',
        );
        const nativeKey =
          adapter.api === 'anthropic-messages'
            ? (Object.entries(headers).find(([name]) => name.toLowerCase() === 'x-api-key')?.[1] ??
              apiKey)
            : undefined;
        const bearerKey = auth ? /^Bearer\s+(.+)$/i.exec(auth[1])?.[1] : undefined;
        // Two different authentication headers do not prove which remote account owns files.
        const servingKey = auth
          ? bearerKey && (!nativeKey || nativeKey === bearerKey)
            ? bearerKey
            : ''
          : (nativeKey ?? apiKey);
        const serving = createDeepseekConnection(provider.id, connection.baseUrl, servingKey);
        return withPiDeepseekFiles(stream, async (document, signal) => {
          try {
            return await uploadDeepseekDocument(serving, document, signal);
          } catch (error) {
            signal.throwIfAborted();
            if (document.isCurrent || !(error instanceof DeepseekDocumentUnavailableError)) {
              throw error;
            }
            return null;
          }
        });
      };
      const primaryStream = bindProviderStream(
        await bindPiStream(adapter, streamBinding),
        selectedApiKey.value,
      );
      const hasAuthHeader = Object.keys(headers).some((name) =>
        adapter.authHeaderNames.includes(name.toLowerCase()),
      );
      const capturedContext = createAiUsageCaptureContext({
        credentialReceipt:
          !vertex && hasAuthHeader ? { attribution: 'unknown' } : selectedApiKey.apiKeySelection,
        messageRef: null,
        modelId,
        modelName: model.name,
        pricing: model.pricing,
        providerId: provider.id,
        providerName: provider.name,
        reportedCostCurrency: provider.reportedCostCurrency,
        source: null,
        trustProviderReportedCost: provider.apiFeatures.reportsActualCost,
      });
      const usageContext: RuntimeUsageContext = {
        credentialReceipt: capturedContext.credentialReceipt,
        modelId: capturedContext.modelId,
        modelName: capturedContext.modelName,
        pricingSnapshot: capturedContext.pricingSnapshot,
        providerId: capturedContext.providerId,
        providerName: capturedContext.providerName,
        reportedCostCurrency: capturedContext.reportedCostCurrency,
        trustProviderReportedCost: capturedContext.trustProviderReportedCost,
      };

      const selectedKeyId =
        'id' in usageContext.credentialReceipt ? usageContext.credentialReceipt.id : undefined;
      const enabledKeys =
        apiKeyOverride === undefined &&
        selectedKeyId !== undefined &&
        provider.apiKeys.filter((key) => key.isEnabled).length > 1
          ? (await providerService.listApiKeys(provider.id, { enabled: true })).keys
          : [];
      const selectedIndex = enabledKeys.findIndex((key) => key.id === selectedKeyId);
      const fallbackKeys =
        selectedIndex < 0
          ? []
          : [...enabledKeys.slice(selectedIndex + 1), ...enabledKeys.slice(0, selectedIndex)];
      const primaryReceipt = usageContext.credentialReceipt;
      const streamFn =
        fallbackKeys.length === 0
          ? primaryStream
          : withPiApiKeyFallback([
              async () => {
                usageContext.credentialReceipt = primaryReceipt;
                return primaryStream;
              },
              ...fallbackKeys.map((key) => async () => {
                const selected = await providerService.resolveApiKey(provider.id, key.key);
                const stream = await bindPiStream(adapter, {
                  ...streamBinding,
                  apiKey: selected.value,
                });
                usageContext.credentialReceipt = selected.apiKeySelection;
                return bindProviderStream(stream, selected.value);
              }),
            ]);

      const redactionValues: string[] = [
        ...(vertex ? [vertex.accessToken, `Bearer ${vertex.accessToken}`] : []),
        ...collectRedactionValues(selectedApiKey.value, headers),
        ...(oauth
          ? Object.values(oauth.auth.headers ?? {}).flatMap((value) => {
              if (value === null) return [];
              const token = /^Bearer\s+(.+)$/i.exec(value)?.[1];
              return token ? [token] : [];
            })
          : []),
        ...fallbackKeys.map((key) => key.key),
      ];
      const timedStream = withPiStreamIdleTimeout(streamFn);
      return {
        defaultThinkingLevel: resolveDefaultThinkingLevel(invocationModel),
        maxInputTokens: model.maxInputTokens,
        configuredContextWindow,
        contextWindowSource,
        configuredMaxOutputTokens,
        maxOutputTokensSource,
        isOpenRouter,
        model: piModel,
        redactionValues,
        shouldStream,
        streamFn: isDeepSeekModel(model) ? withPiDeepseekDsml(timedStream) : timedStream,
        supportsTools: preflight.supportsTools,
        nativeWebTools:
          oauth && !OFFICIAL_API_ACCOUNTS.has(oauth.id)
            ? NO_NATIVE_WEB_TOOLS
            : resolveNativeWebTools({
                adapter,
                connection,
                maxTokens:
                  defaultOutputPolicy.mode === 'limit' ? defaultOutputPolicy.maxTokens : undefined,
                model,
                provider,
                runtimeOptions,
              }),
        deepseekSafetyCheck:
          provider.id === 'deepseek' &&
          provider.authType === 'api-key' &&
          modelId === 'deepseek-flash' &&
          application.get('PreferenceService').readCached('chat.deepseek.safety_check'),
        usageContext,
      };
    },
  };
}

/**
 * Sign-ins that authenticate the provider's ordinary API. The others reach a subscription
 * endpoint, which has no reviewed native web tool.
 */
const OFFICIAL_API_ACCOUNTS: ReadonlySet<string> = new Set(['xai', 'openrouter']);

const NO_NATIVE_WEB_TOOLS: PiNativeWebTools = {
  search: false,
  fetch: false,
  functionToolMixing: false,
};

const DIRECT_NATIVE_WEB_PROVIDERS = new Set([
  'openai',
  'anthropic',
  'gemini',
  'deepseek',
  'grok',
  'doubao',
  'zhipu',
  'zai',
  'dashscope',
  'qwencloud',
  'perplexity',
]);

function resolveDirectNativeFailureGroup(
  provider: Provider,
  connection: ReturnType<typeof resolveProviderConnection>,
  adapter: PiApiAdapter,
): string | undefined {
  if (!connection.endpointType || !normalizeKnownEndpointUrl(connection.baseUrl)) return undefined;
  const preset = providerRegistryService.resolvePresetEndpointBaseUrl(
    provider,
    connection.endpointType,
  );
  if (!preset || !DIRECT_NATIVE_WEB_PROVIDERS.has(preset.presetId)) return undefined;
  const appendVersion = shouldAppendProviderApiVersion(provider);
  const actual = normalizeKnownEndpointUrl(
    adapter.formatBaseUrl(connection.baseUrl.trim(), appendVersion),
  );
  const expected = normalizeKnownEndpointUrl(
    adapter.formatBaseUrl(preset.baseUrl.trim(), appendVersion),
  );
  return actual !== null && actual === expected
    ? formatDirectWebFailureGroup(preset.presetId)
    : undefined;
}

function resolveNativeWebTools({
  adapter,
  connection,
  maxTokens,
  model,
  provider,
  runtimeOptions,
}: {
  adapter: PiApiAdapter;
  connection: ReturnType<typeof resolveProviderConnection>;
  maxTokens: number | undefined;
  model: Model;
  provider: Provider;
  runtimeOptions: RuntimeOptions;
}): PiNativeWebTools {
  if (!connection.endpointType) return NO_NATIVE_WEB_TOOLS;
  const { api } = adapter;
  if (
    provider.authType === 'api-key' &&
    provider.id === 'deepseek' &&
    connection.wireModelId === 'deepseek-flash'
  ) {
    const dialect =
      api === 'anthropic-messages'
        ? 'deepseek-messages'
        : api === 'openai-responses'
          ? 'deepseek-responses'
          : api === 'openai-completions'
            ? 'deepseek-chat'
            : undefined;
    if (dialect) {
      const failureGroup = resolveDirectNativeFailureGroup(provider, connection, adapter);
      return {
        dialect,
        search: true,
        fetch: true,
        functionToolMixing: false,
        ...(failureGroup ? { failureGroup } : {}),
      };
    }
  }
  const serverTools = providerRegistryService.resolveServerTools(
    provider,
    connection.wireModelId,
    connection.endpointType,
  );
  const dialect = resolveWebDialect(api, provider, connection.wireModelId);
  if (!serverTools.length || !dialect) return NO_NATIVE_WEB_TOOLS;
  const reasoningProfile = providerRegistryService.resolveReasoningProfile(
    provider,
    model,
    connection.endpointType,
  );
  const invocationModel = reasoningProfile.support
    ? {
        ...model,
        reasoning: projectRuntimeReasoning(reasoningProfile.support, reasoningProfile.wire),
      }
    : model;
  const selection =
    runtimeOptions.reasoningEffort === 'off' ? 'none' : runtimeOptions.reasoningEffort;
  const invocation = resolveReasoningInvocation({
    model: invocationModel,
    profile: reasoningProfile.wire,
    selection,
    maxTokens,
  });
  const emittedEffort = invocation.emissions.findLast(
    ({ target }) =>
      target === 'reasoningEffort' ||
      target === 'reasoning_effort' ||
      target === 'reasoning.effort' ||
      target === 'extra_body.reasoning_effort',
  )?.value;
  const effectiveEffort =
    typeof emittedEffort === 'string'
      ? emittedEffort
      : (invocation.effort ?? invocationModel.reasoning?.defaultEffort);
  const search =
    serverTools.includes('web-search') &&
    !(
      effectiveEffort !== undefined &&
      (dialect === 'openai-responses' ||
        dialect === 'openai-preview' ||
        api === 'openai-completions') &&
      isWebSearchEffortUnsupported(connection.wireModelId, effectiveEffort)
    );
  const dashscopeFetch =
    search &&
    (dialect === 'dashscope-responses' ||
      (dialect === 'dashscope' &&
        model.supportsStreaming !== false &&
        // Qwen 3.8 Chat serves search without agent_max; its extractor is on Responses.
        !/^qwen3[.-]8\b/.test(connection.wireModelId))) &&
    selection !== 'none' &&
    effectiveEffort !== 'none' &&
    invocation.kind !== 'off' &&
    invocation.emissions.findLast(({ target }) => target === 'enable_thinking')?.value !== false;
  const fetch =
    serverTools.includes('url-context') &&
    (dialect === 'google' ||
      dialect === 'anthropic' ||
      dialect === 'qwen-anthropic' ||
      dashscopeFetch);
  const failureGroup =
    search || fetch ? resolveDirectNativeFailureGroup(provider, connection, adapter) : undefined;
  return {
    search,
    fetch,
    ...(failureGroup ? { failureGroup } : {}),
    // Gemini before 3 rejects functions beside its native tools, and Vertex's SDK rejects includeServerSideToolInvocations.
    functionToolMixing:
      dialect !== 'google' ||
      (api !== 'google-vertex' && supportsServerToolFunctionMixing(connection.wireModelId)),
    dialect,
  };
}

// QwenCloud exposes these exact SKUs on Responses, including documented aliases.
const QWENCLOUD_RESPONSES_ONLY_SEARCH =
  /^(?:deepseek-v4-(?:pro(?:-0813)?|flash(?:-0731)?)|deepseek-v4[.-]1-flash(?:-1017)?|glm-5[.-]2|kimi-k3)$/;

/** The adapter that serves a declared native tool on this endpoint, if one has been written. */
function resolveWebDialect(
  api: SupportedPiApi,
  provider: Provider,
  wireModelId: string,
): PiWebDialect | undefined {
  if (provider.authType === 'iam-gcp' && api !== 'google-vertex') return undefined;
  const preset = provider.presetProviderId ?? provider.id;
  const qwenFamily = preset === 'dashscope' || preset === 'qwencloud';
  const normalizedModelId = normalizeModelId(wireModelId);
  if (qwenFamily && api === 'anthropic-messages') {
    // Catalog normalization also matches undated aliases; these tools require the named SKUs.
    if (normalizedModelId === 'deepseek-v4-1-flash' && wireModelId !== 'deepseek-v4.1-flash-1017')
      return undefined;
    if (normalizedModelId === 'deepseek-v4-flash' && wireModelId !== 'deepseek-v4-flash-0731')
      return undefined;
  }
  const dashscopeHostedSearch = ['glm-5.2', 'kimi-k3', 'kimi/kimi-k3'].includes(wireModelId);
  switch (api) {
    case 'openai-responses':
      if (preset === 'grok') return 'xai';
      if (preset === 'poe') return 'openai-preview';
      // Mainland Qwen and the documented hosted SKUs serve Responses search.
      if (preset === 'dashscope') {
        return /^qwen3[.-]/.test(wireModelId) || dashscopeHostedSearch
          ? 'dashscope-responses'
          : undefined;
      }
      if (preset === 'qwencloud' && !QWENCLOUD_RESPONSES_ONLY_SEARCH.test(wireModelId))
        return undefined;
      return 'openai-responses';
    case 'azure-openai-responses':
      return 'openai-preview';
    case 'anthropic-messages':
      return qwenFamily ? 'qwen-anthropic' : 'anthropic';
    case 'google-generative-ai':
    case 'google-vertex':
      return 'google';
    case 'openai-completions':
      // Hosted GLM/Kimi search uses Responses or Anthropic, never enable_search.
      if (preset === 'dashscope' && ['glm-5-2', 'kimi-k3'].includes(normalizedModelId))
        return undefined;
      if (preset === 'qwencloud' && QWENCLOUD_RESPONSES_ONLY_SEARCH.test(wireModelId))
        return undefined;
      if (preset === 'zhipu' || preset === 'zai') return 'zhipu';
      return preset === 'dashscope' ||
        preset === 'qwencloud' ||
        preset === 'openrouter' ||
        preset === 'perplexity'
        ? preset
        : undefined;
    default:
      return undefined;
  }
}

async function resolveConfiguredPiModel(runtimeModel: RuntimeModel) {
  const uniqueModelId = createUniqueModelId(runtimeModel.providerId, runtimeModel.modelId);
  const [provider, stored] = await Promise.all([
    providerService.getByProviderId(runtimeModel.providerId),
    typeof modelService.getResolvedById === 'function'
      ? modelService.getResolvedById(uniqueModelId)
      : modelService.getById(uniqueModelId).then((model) =>
          model
            ? {
                model,
                limitSources: fallbackLimitSources(model),
              }
            : null,
        ),
  ]);
  const model = stored?.model;
  const isDevMock = provider.id === DEV_MOCK_PROVIDER_ID;
  if (!isDevMock && isDevMockStrictModeEnabled()) {
    throw new Error(`Offline strict dev-mock mode blocks real provider call: ${uniqueModelId}`);
  }
  if (!model || (isDevMock && !isDevMockProviderEnabled())) {
    throw new Error(`Model is not configured: ${uniqueModelId}`);
  }

  const connection = resolveProviderConnection(provider, model);
  const piBinding = requirePiLanguageBinding(resolvePiLanguageBinding(provider, connection));
  const adapter = resolvePiApiAdapter(
    piBinding.endpointType,
    (provider.presetProviderId ?? provider.id) === 'openai-codex'
      ? 'openai-codex'
      : connection.adapterFamily,
  );

  return {
    adapter,
    connection,
    isDevMock,
    limitSources: stored.limitSources,
    model,
    preflight: toPiModelPreflight(model, adapter.api),
    provider,
  };
}

function fallbackLimitSources(model: Model): ResolvedModelLimitSources {
  const classify = (value: number | undefined): PiModelLimitSource => {
    if (positiveTokenCount(value) === undefined) return 'unknown';
    if (model.providerId === CLOUD_PROVIDER_ID || model.presetModelId) return 'catalog';
    return 'configured';
  };
  return {
    contextWindow: classify(model.contextWindow),
    maxOutputTokens: classify(model.maxOutputTokens),
  };
}

function isOpenRouterConnection(provider: Provider, baseUrl: string): boolean {
  return (
    provider.id === 'openrouter' ||
    provider.presetProviderId === 'openrouter' ||
    isProviderHost(baseUrl, 'openrouter.ai')
  );
}

function supportsPiInlinePdf(api: SupportedPiApi | undefined, model: Model): boolean {
  return (
    (api === 'openai-responses' || api === 'azure-openai-responses') &&
    !isDeepSeekModel(model) &&
    model.capabilities.includes(MODEL_CAPABILITY.IMAGE_RECOGNITION)
  );
}

export function toPiModelPreflight(model: Model, api?: SupportedPiApi): RuntimeModelPreflight {
  const configuredContextWindow = positiveTokenCount(model.contextWindow);
  const configuredMaxOutputTokens = positiveTokenCount(model.maxOutputTokens);
  const contextWindow = configuredContextWindow ?? DEFAULT_MODEL_CONTEXT_WINDOW;
  const maxOutputTokens = configuredMaxOutputTokens ?? DEFAULT_MODEL_MAX_OUTPUT_TOKENS;
  // These are model limits; the Runtime budgets input and output together for each request.
  const maxInputTokens = Math.max(
    0,
    Math.min(model.maxInputTokens ?? contextWindow, contextWindow),
  );

  return {
    contextWindow,
    ...(configuredContextWindow !== undefined ? { configuredContextWindow } : {}),
    inputModalities: supportsChatImageInput(model) ? ['text', 'image'] : ['text'],
    maxInputTokens,
    maxOutputTokens,
    ...(configuredMaxOutputTokens !== undefined ? { configuredMaxOutputTokens } : {}),
    ...(supportsPiInlinePdf(api, model) ? { supportsInlinePdf: true } : {}),
    supportsTools: model.capabilities.includes(MODEL_CAPABILITY.FUNCTION_CALL),
  };
}

function resolvePiServiceTier(
  provider: Provider,
  model: Model,
  api: SupportedPiApi,
  endpointType: EndpointType | undefined,
): { serviceTier: string; serviceTierKey: string } | undefined {
  // A Codex login uses a separate API from a configured OpenAI Responses endpoint.
  const control =
    endpointType &&
    (api !== 'openai-codex-responses' ||
      (provider.presetProviderId ?? provider.id) === 'openai-codex')
      ? providerRegistryService.lookupModel(provider.id, model.modelId, provider, endpointType)
          .serviceTierControl
      : undefined;
  const selection = provider.settings.serviceTier;
  const rawSelection = typeof selection === 'string' ? selection.trim() : undefined;
  if (control) {
    const { delivery, values } = control.wire;
    const selectedOption = control.options.find((option) => option === rawSelection);
    const selectedWireValue =
      (selectedOption && values[selectedOption]) ||
      Object.values(values).find((value) => value === rawSelection);
    const serviceTier = selectedWireValue ?? values[control.default];
    const serviceTierKey =
      delivery.type === 'provider-option' &&
      delivery.key === 'serviceTier' &&
      (endpointType === ENDPOINT_TYPE.OPENAI_RESPONSES ||
        endpointType === ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS ||
        endpointType === ENDPOINT_TYPE.ANTHROPIC_MESSAGES)
        ? 'service_tier'
        : delivery.key;
    return serviceTier ? { serviceTier, serviceTierKey } : undefined;
  }

  if (
    provider.apiFeatures.serviceTier &&
    provider.authType !== 'iam-gcp' &&
    rawSelection &&
    (api === 'openai-completions' ||
      api === 'openai-responses' ||
      api === 'azure-openai-responses' ||
      api === 'anthropic-messages')
  ) {
    return { serviceTier: rawSelection, serviceTierKey: 'service_tier' };
  }
  return undefined;
}

function collectRedactionValues(apiKey: string, headers: Record<string, string>): string[] {
  return [
    apiKey,
    ...Object.entries(headers).flatMap(([name, value]) =>
      /authorization|api[-_]key|token|secret/i.test(name) ? [value] : [],
    ),
  ];
}

/** Desktop Agent token-field rules, allowing gateway namespace prefixes. */
function isOpenAIReasoningModelId(modelId: string): boolean {
  return /^(?:[^:]+:)*(?:o1|o3|o4-mini|gpt-6|gpt-5(?!-chat))/.test(getLowerBaseModelName(modelId));
}

const officialCatalogs = new Map<string, Record<string, PiModel<SupportedPiApi>>>([
  ['api.anthropic.com', ANTHROPIC_MODELS],
  ['api.deepseek.com', DEEPSEEK_MODELS],
  ['api.kimi.com', KIMI_CODING_MODELS],
  ['api.openai.com', OPENAI_MODELS],
  ['api.x.ai', XAI_MODELS],
  ['generativelanguage.googleapis.com', GOOGLE_MODELS],
]);

const GOOGLE_COMPAT_KEYS = ['thinkingConfig', 'requiresToolCallId', 'supportsStrictMode'] as const;

const GOOGLE_MODEL_CATALOG = GOOGLE_MODELS as Record<string, PiModel<SupportedPiApi>>;
const GOOGLE_VERTEX_MODEL_CATALOG = GOOGLE_VERTEX_MODELS as Record<string, PiModel<SupportedPiApi>>;

function googleModelCompat(modelId: string, api: SupportedPiApi) {
  const stripped = modelId.replace(/^google\//, '');
  const entry =
    api === 'google-vertex'
      ? (GOOGLE_VERTEX_MODEL_CATALOG[stripped] ?? GOOGLE_MODEL_CATALOG[stripped])
      : GOOGLE_MODEL_CATALOG[stripped];
  if (!entry?.compat) return undefined;
  const source = entry.compat as Record<string, unknown>;
  const picked: Record<string, unknown> = {};
  for (const key of GOOGLE_COMPAT_KEYS) {
    if (source[key] !== undefined) picked[key] = source[key];
  }
  return Object.keys(picked).length > 0 ? picked : undefined;
}

const OFFICIAL_CACHE_AND_TOOL_COMPAT_KEYS = [
  'supportsMidConvoSystemMessages',
  'supportsMidConvoToolChanges',
  'supportsMidConvoToolAdditions',
  'supportsAdditionalTools',
  'supportsToolSearch',
  'supportsOpenAIGrammarTools',
  'supportsLongCacheRetention',
  'supportsExplicitPromptCacheMode',
  'promptCacheKeyMode',
] as const;

function officialModelCompat(baseUrl: string, modelId: string, api: SupportedPiApi) {
  let url: URL;
  try {
    url = new URL(baseUrl);
  } catch {
    return undefined;
  }
  if (url.protocol !== 'https:' || url.port) return undefined;
  const entry = officialCatalogs.get(url.hostname)?.[modelId];
  if (!entry || entry.id !== modelId || entry.api !== api || !entry.compat) return undefined;
  // Inherit only verified cache and mid-conversation tool/grammar transport flags;
  // Cherry's provider registry and request parameter layer own reasoning, sampling, and fallbacks.
  const source = entry.compat as Record<string, unknown>;
  const picked: Record<string, unknown> = {};
  for (const key of OFFICIAL_CACHE_AND_TOOL_COMPAT_KEYS) {
    if (source[key] !== undefined) picked[key] = source[key];
  }
  return Object.keys(picked).length > 0 ? picked : undefined;
}

function isProviderHost(baseUrl: string, hostname: string): boolean {
  try {
    return new URL(baseUrl).hostname === hostname;
  } catch {
    return false;
  }
}

function resolveDefaultThinkingLevel(model: Model): ModelThinkingLevel {
  if (!model.reasoning) return 'off';
  const effort = model.reasoning.defaultEffort ?? 'medium';
  if (effort === 'none') return 'off';
  if (effort === 'auto') return 'medium';
  return effort;
}
