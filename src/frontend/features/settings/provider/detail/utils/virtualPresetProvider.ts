import { ENDPOINT_TYPE } from '@cherrystudio/provider-registry';
import { bundledProviders } from '@cherrystudio/provider-registry/data/providers';

import type { EndpointType } from '@/shared/data/types/model';
import {
  DEFAULT_API_FEATURES,
  DEFAULT_PROVIDER_SETTINGS,
  type AuthType,
  type EndpointConfigs,
  type Provider,
  type ProviderAuthMethod,
  type ProviderModelListSource,
  type ProviderWebsites,
} from '@/shared/data/types/provider';

type VirtualPresetOverride = {
  authMethods?: ProviderAuthMethod[];
  authOptional?: boolean;
  authType?: AuthType;
  defaultChatEndpoint?: EndpointType;
  endpointConfigs?: EndpointConfigs;
  modelListSource?: ProviderModelListSource;
  name?: string;
  websites?: ProviderWebsites;
};

/**
 * Mirrors Mobile's catalog overrides for un-installed presets so the detail screen can render
 * an accurate zero-DB-write setup view before the user commits credentials.
 */
const VIRTUAL_PRESET_OVERRIDES: Record<string, VirtualPresetOverride> = {
  '302ai': { authMethods: ['api-key', 'oauth'] },
  aihubmix: { authMethods: ['api-key', 'oauth'] },
  aionly: { authMethods: ['api-key', 'oauth'] },
  'aws-bedrock': { authType: 'iam-aws', modelListSource: 'registry' },
  'azure-openai': {
    authType: 'iam-azure',
    defaultChatEndpoint: ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS,
  },
  cherryin: { authMethods: ['api-key', 'oauth'] },
  'claude-code': { authMethods: ['external-cli'], modelListSource: 'registry' },
  copilot: { authMethods: ['oauth'] },
  github: {
    defaultChatEndpoint: ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS,
    endpointConfigs: {
      'openai-chat-completions': {
        adapterFamily: 'openai-compatible',
        baseUrl: 'https://models.github.ai/inference',
      },
    },
    name: 'Github Models',
    websites: {
      apiKey: 'https://github.com/settings/tokens',
      docs: 'https://docs.github.com/en/github-models',
      models: 'https://github.com/marketplace/models',
      official: 'https://github.com/marketplace/models',
    },
  },
  gpustack: { authOptional: true },
  grok: { authMethods: ['api-key', 'oauth'] },
  'grok-cli': { authMethods: ['oauth'], modelListSource: 'registry' },
  'kimi-coding': {
    authMethods: ['oauth'],
    defaultChatEndpoint: ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS,
    endpointConfigs: {
      'openai-chat-completions': {
        adapterFamily: 'openai-compatible',
        baseUrl: 'https://api.kimi.com/coding/v1',
      },
    },
    modelListSource: 'registry',
    name: 'Kimi Code',
    websites: { official: 'https://www.kimi.com/code' },
  },
  lmstudio: { authOptional: true },
  longcat: { modelListSource: 'registry' },
  meta: {
    authMethods: ['oauth'],
    defaultChatEndpoint: ENDPOINT_TYPE.OPENAI_RESPONSES,
    endpointConfigs: {
      'openai-responses': {
        adapterFamily: 'openai',
        baseUrl: 'https://api.meta.ai/v1',
      },
    },
    modelListSource: 'registry',
    name: 'Meta',
    websites: { official: 'https://www.meta.ai' },
  },
  ollama: { authOptional: true },
  'openai-codex': { authMethods: ['oauth'], modelListSource: 'registry' },
  openrouter: { authMethods: ['api-key', 'oauth'] },
  ovms: { authOptional: true },
  ppio: { authMethods: ['api-key', 'oauth'] },
  requesty: {
    defaultChatEndpoint: ENDPOINT_TYPE.OPENAI_CHAT_COMPLETIONS,
    endpointConfigs: {
      'openai-chat-completions': {
        adapterFamily: 'openai-compatible',
        baseUrl: 'https://router.requesty.ai/v1',
      },
    },
    name: 'Requesty',
    websites: {
      apiKey: 'https://app.requesty.ai/api-keys',
      docs: 'https://docs.requesty.ai',
      models: 'https://www.requesty.ai/models',
      official: 'https://requesty.ai/',
    },
  },
  silicon: { authMethods: ['api-key', 'oauth'] },
  tokenhub: { modelListSource: 'registry' },
  vertexai: {
    authType: 'iam-gcp',
    defaultChatEndpoint: ENDPOINT_TYPE.GOOGLE_GENERATE_CONTENT,
  },
  voyageai: { modelListSource: 'registry' },
};

const bundledById = new Map(bundledProviders.providers.map((provider) => [provider.id, provider]));

/**
 * Builds an in-memory `Provider` preview for an un-installed catalog preset so browsing
 * the detail screen performs zero SQLite writes until the user commits credentials.
 */
export function buildVirtualPresetProvider(
  presetId: string,
  fallbackName?: string,
): Provider | null {
  const bundled = bundledById.get(presetId);
  const override = VIRTUAL_PRESET_OVERRIDES[presetId];
  if (!bundled && !override) return null;

  const endpointConfigs: EndpointConfigs = {};
  if (bundled?.endpointConfigs) {
    for (const [endpoint, config] of Object.entries(bundled.endpointConfigs)) {
      if (!config) continue;
      endpointConfigs[endpoint as EndpointType] = {
        ...(config.adapterFamily ? { adapterFamily: config.adapterFamily } : {}),
        ...(config.baseUrl ? { baseUrl: config.baseUrl } : {}),
      };
    }
  }
  if (override?.endpointConfigs) {
    for (const [endpoint, config] of Object.entries(override.endpointConfigs)) {
      if (!config) continue;
      endpointConfigs[endpoint as EndpointType] = {
        ...endpointConfigs[endpoint as EndpointType],
        ...config,
      };
    }
  }

  const defaultChatEndpoint =
    override?.defaultChatEndpoint ??
    (bundled?.defaultChatEndpoint as EndpointType | undefined) ??
    (Object.keys(endpointConfigs)[0] as EndpointType | undefined);

  const authType: AuthType = override?.authType ?? 'api-key';

  const websites: ProviderWebsites | undefined = override?.websites ?? bundled?.metadata?.website;

  return {
    apiFeatures: DEFAULT_API_FEATURES,
    apiKeys: [],
    authMethods: override?.authMethods ?? bundled?.authMethods,
    authOptional: override?.authOptional ?? bundled?.authOptional,
    authType,
    defaultChatEndpoint,
    description: bundled?.description,
    endpointConfigs: Object.keys(endpointConfigs).length > 0 ? endpointConfigs : undefined,
    id: presetId,
    isEnabled: false,
    modelListSource: override?.modelListSource ?? 'api',
    name: override?.name ?? bundled?.name ?? fallbackName ?? presetId,
    presetProviderId: bundled?.presetProviderId ?? presetId,
    settings: DEFAULT_PROVIDER_SETTINGS,
    websites,
  };
}
