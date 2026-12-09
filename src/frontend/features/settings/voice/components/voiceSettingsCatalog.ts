import type { TFunction } from 'i18next';

import type {
  VoiceAccountSummary,
  VoiceCapability,
  VoiceEngineId,
  VoiceModelInfo,
  VoiceStandaloneCredentialInput,
  VoiceVendorCapability,
  VoiceVendorId,
} from '@/shared/contracts/voice';

export const VOICE_ENGINES_BY_CAPABILITY = {
  dictation: [
    'system',
    'sensevoice',
    'openai',
    'volcengine',
    'dashscope',
    'deepseek',
    'openai-compatible',
  ],
  transcription: ['sensevoice', 'system', 'openai', 'deepseek', 'openai-compatible'],
  speech: [
    'system',
    'openai',
    'minimax',
    'volcengine',
    'elevenlabs',
    'deepseek',
    'openai-compatible',
  ],
} as const satisfies Record<VoiceCapability, readonly VoiceEngineId[]>;

export type SpeechSettingsEngine = (typeof VOICE_ENGINES_BY_CAPABILITY.speech)[number];

export const VOICE_VENDOR_IDS = [
  'openai',
  'gemini',
  'volcengine',
  'minimax',
  'dashscope',
  'elevenlabs',
  'deepseek',
  'openai-compatible',
] as const satisfies readonly VoiceVendorId[];

export type VoiceCredentialField = Exclude<
  keyof VoiceStandaloneCredentialInput,
  'cluster' | 'region'
>;

type VendorSettings = {
  labelKey: string;
  chatProvider?: { providerId: string; providerName: string };
  fields: readonly { name: VoiceCredentialField; required?: true }[];
  regional?: true;
};

const API_KEY = { name: 'apiKey', required: true } as const;
const API_KEY_AND_URL = [API_KEY, { name: 'baseUrl' }] as const;

export const VOICE_VENDOR_SETTINGS: Record<VoiceVendorId, VendorSettings> = {
  openai: {
    labelKey: 'settings.voice.engine.openai',
    chatProvider: { providerId: 'openai', providerName: 'OpenAI' },
    fields: API_KEY_AND_URL,
  },
  gemini: {
    labelKey: 'settings.voice.engine.gemini',
    chatProvider: { providerId: 'gemini', providerName: 'Gemini' },
    fields: API_KEY_AND_URL,
  },
  volcengine: {
    labelKey: 'settings.voice.engine.volcengine',
    fields: [
      { name: 'appId', required: true },
      { name: 'accessToken', required: true },
      { name: 'resourceId' },
    ],
  },
  minimax: {
    labelKey: 'settings.voice.engine.minimax',
    chatProvider: { providerId: 'minimax', providerName: 'MiniMax' },
    fields: API_KEY_AND_URL,
    regional: true,
  },
  dashscope: {
    labelKey: 'settings.voice.engine.dashscope',
    chatProvider: { providerId: 'dashscope', providerName: 'DashScope' },
    fields: API_KEY_AND_URL,
    regional: true,
  },
  elevenlabs: {
    labelKey: 'settings.voice.engine.elevenlabs',
    fields: [API_KEY],
  },
  deepseek: {
    labelKey: 'settings.voice.engine.deepseek',
    chatProvider: { providerId: 'deepseek', providerName: 'DeepSeek' },
    fields: API_KEY_AND_URL,
  },
  'openai-compatible': {
    labelKey: 'settings.voice.engine.openai-compatible',
    fields: [{ name: 'baseUrl', required: true }, { name: 'apiKey' }],
  },
};

const MODEL_CAPABILITIES: Record<VoiceCapability | 'call', readonly VoiceVendorCapability[]> = {
  dictation: ['stt-stream'],
  transcription: ['stt-batch'],
  speech: ['tts-stream', 'tts-batch'],
  call: ['realtime-s2s'],
};

export function filterVoiceModels(
  models: readonly VoiceModelInfo[],
  vendorId: VoiceVendorId,
  capability: VoiceCapability | 'call',
): VoiceModelInfo[] {
  const capabilities =
    capability === 'dictation' && vendorId === 'openai-compatible'
      ? MODEL_CAPABILITIES.transcription
      : MODEL_CAPABILITIES[capability];
  return models.filter(
    (model) =>
      model.vendorId === vendorId && capabilities.some((kind) => model.capabilities.includes(kind)),
  );
}

export function resolveVoiceAccount(
  accounts: readonly VoiceAccountSummary[],
  vendorId: VoiceVendorId,
) {
  return (
    accounts.find((account) => account.vendorId === vendorId && account.source === 'standalone') ??
    accounts.find((account) => account.vendorId === vendorId && account.source === 'chat-provider')
  );
}

export const VOICE_REGION_KEYS = {
  cn: 'settings.voice.services.region.cn',
  global: 'settings.voice.services.region.global',
} as const;

export function describeVoiceAccount(
  t: TFunction,
  accounts: readonly VoiceAccountSummary[] | undefined,
  vendorId: VoiceVendorId,
  isError: boolean,
) {
  if (!accounts)
    return t(isError ? 'settings.voice.services.loadFailed' : 'settings.voice.model.checking');

  const account = resolveVoiceAccount(accounts, vendorId);
  if (!account) return t('settings.voice.services.notConfigured');
  const source =
    account.source === 'standalone'
      ? t('settings.voice.services.configured')
      : t('settings.voice.services.fromProvider', {
          provider: account.providerName ?? t(VOICE_VENDOR_SETTINGS[vendorId].labelKey),
        });
  return account.region ? `${source} · ${t(VOICE_REGION_KEYS[account.region])}` : source;
}
