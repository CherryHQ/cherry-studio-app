import { listModels, type ModelListResult } from '@cherrystudio/ai-runtime/provider';
import { ENDPOINT_TYPE, MODEL_CAPABILITY } from '@cherrystudio/provider-registry';
import type { Model as PiModel } from '@earendil-works/pi-ai';
import { getSupportedThinkingLevels } from '@earendil-works/pi-ai/models';

import { ProviderAccountError } from '@/shared/contracts/providerAccounts';
import type { PiOAuthProviderId } from '@/shared/data/providerOAuth';
import type { Model } from '@/shared/data/types/model';
import type { Provider } from '@/shared/data/types/provider';

import type { SupportedPiApi } from './piApiAdapters';
import type { PiProviderAccountAdapter } from './PiProviderAccountAdapter';

export type ResolvedPiOAuth = NonNullable<
  Awaited<ReturnType<PiProviderAccountAdapter['resolveAuth']>>
>;

/** Selective official catalogs preserve per-model API, compatibility headers, and thinking metadata. */
async function catalog(id: PiOAuthProviderId): Promise<Record<string, PiModel<SupportedPiApi>>> {
  switch (id) {
    case 'github-copilot':
      return (await import('@earendil-works/pi-ai/providers/github-copilot.models'))
        .GITHUB_COPILOT_MODELS;
    case 'openai-codex':
      return (await import('@earendil-works/pi-ai/providers/openai-codex.models'))
        .OPENAI_CODEX_MODELS;
    case 'kimi-coding':
      return (await import('@earendil-works/pi-ai/providers/kimi-coding.models'))
        .KIMI_CODING_MODELS;
    case 'xai':
      return (await import('@earendil-works/pi-ai/providers/xai.models')).XAI_MODELS;
    case 'openrouter':
      return {};
  }
}

export async function resolveOAuthPiModel(auth: ResolvedPiOAuth, modelId: string) {
  if (auth.id === 'openrouter') return undefined;
  const model = (await catalog(auth.id))[modelId];
  if (!model) {
    throw new ProviderAccountError('configuration', { detail: 'model_not_in_catalog' });
  }
  if (auth.availableModelIds && !auth.availableModelIds.includes(modelId)) {
    throw new ProviderAccountError('configuration', { detail: 'model_not_in_account' });
  }
  return model;
}

/** Lists the provider's own models with a credential from an account sign-in. */
export function listBearerModels(
  provider: Provider,
  token: string,
  signal: AbortSignal,
): Promise<ModelListResult> {
  return listModels(
    provider,
    {
      getRotatedApiKey: () => token,
      getAuthConfig: async () => undefined,
      getVertexAccessToken: async () => {
        throw new ProviderAccountError('unsupported');
      },
    },
    signal,
    { throwOnError: true },
  );
}

export async function listPiOAuthModels(
  provider: Provider,
  auth: ResolvedPiOAuth,
  signal: AbortSignal,
): Promise<ModelListResult> {
  if (auth.id === 'openrouter') {
    // OpenRouter OAuth mints an ordinary API key. Keep discovery on the existing provider path.
    requireOAuthEndpoint(provider, 'openrouter');
    return listBearerModels(provider, auth.auth.apiKey ?? '', signal);
  }
  const entries = Object.values(await catalog(auth.id));
  signal.throwIfAborted();
  const models = entries
    .filter((model) => !auth.availableModelIds || auth.availableModelIds.includes(model.id))
    .map((model) => ({
      modelId: model.id,
      apiModelId: model.id,
      name: model.name,
      capabilities: [
        MODEL_CAPABILITY.FUNCTION_CALL,
        ...(model.input.includes('image') ? [MODEL_CAPABILITY.IMAGE_RECOGNITION] : []),
        ...(model.reasoning ? [MODEL_CAPABILITY.REASONING] : []),
      ],
      contextWindow: model.contextWindow,
      maxOutputTokens: model.maxTokens,
      inputModalities: model.input,
      outputModalities: ['text'],
      endpointTypes: [endpointForPiApi(model.api)],
      supportsStreaming: true,
      isEnabled: true,
      presetModelId: model.id,
      reasoning: model.reasoning ? modelReasoning(model) : undefined,
    })) satisfies Partial<Model>[];
  return { models, isComplete: true };
}

function modelReasoning(model: PiModel<SupportedPiApi>): NonNullable<Model['reasoning']> {
  const efforts = getSupportedThinkingLevels(model).map((level) =>
    level === 'off' ? 'none' : level,
  );
  return {
    selectableEfforts: efforts,
    supportedEfforts: efforts,
    defaultEffort: efforts.includes('medium')
      ? 'medium'
      : efforts.includes('high')
        ? 'high'
        : efforts[0],
  };
}

export function endpointForPiApi(api: SupportedPiApi) {
  switch (api) {
    case 'anthropic-messages':
      return ENDPOINT_TYPE.ANTHROPIC_MESSAGES;
    case 'openai-completions':
      return ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS;
    case 'google-generative-ai':
    case 'google-vertex':
      return ENDPOINT_TYPE.GOOGLE_GENERATE_CONTENT;
    default:
      return ENDPOINT_TYPE.OPENAI_RESPONSES;
  }
}

/** OAuth credentials always use the official destination, never a user-edited inference host. */
export function requireOAuthEndpoint(provider: Provider, id: PiOAuthProviderId, baseUrl?: string) {
  const hosts: Record<PiOAuthProviderId, readonly string[]> = {
    'github-copilot': ['api.githubcopilot.com', 'api.individual.githubcopilot.com'],
    'openai-codex': ['chatgpt.com'],
    'kimi-coding': ['api.kimi.com'],
    xai: ['api.x.ai'],
    openrouter: ['openrouter.ai'],
  };
  const urls = baseUrl
    ? [baseUrl]
    : Object.values(provider.endpointConfigs ?? {}).map((value) => value?.baseUrl ?? '');
  if (!urls.length)
    throw new ProviderAccountError('configuration', { detail: 'untrusted_endpoint' });
  for (const value of urls) {
    try {
      const url = new URL(value);
      if (
        url.protocol === 'https:' &&
        !url.username &&
        !url.password &&
        hosts[id].includes(url.hostname)
      )
        continue;
    } catch {
      /* Malformed or untrusted endpoints cannot receive account credentials. */
    }
    throw new ProviderAccountError('configuration', { detail: 'untrusted_endpoint' });
  }
}
