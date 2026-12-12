import type { VoiceVendorId } from '@cherrystudio/voice-runtime/contracts';
import { classifyVoiceModel } from '@cherrystudio/voice-runtime/discovery';

import { CLOUD_PROVIDER_ID } from '@/shared/contracts/cloud';
import { MODALITY, MODEL_CAPABILITY, type Model } from '@/shared/data/types/model';
import { resolveProviderType, type Provider } from '@/shared/data/types/provider';

import { isAudioGenerationModel, isRealtimeModel, isSpeechToTextModel } from './modelPurpose';

export type CloudVoiceCapability = 'dictation' | 'speech' | 'realtime';

function getPresetVoiceVendor(preset: string): VoiceVendorId | undefined {
  switch (preset) {
    case 'openai':
    case 'gemini':
    case 'elevenlabs':
      return preset;
    case 'volcengine-speech':
      return 'volcengine';
    case 'minimax':
    case 'minimax-global':
      return 'minimax';
  }
}

export function getProviderVoiceVendor(provider: Provider): VoiceVendorId | undefined {
  if (
    provider.id === CLOUD_PROVIDER_ID ||
    provider.authType !== 'api-key' ||
    (provider.authMethods?.length && !provider.authMethods.includes('api-key'))
  )
    return undefined;

  const preset = provider.presetProviderId ?? provider.id;
  const vendor = getPresetVoiceVendor(preset);
  if (vendor || preset === 'deepseek') return vendor;
  const type = resolveProviderType(provider);
  if (type === 'gemini') return 'gemini';
  if (type === 'openai' || type === 'openai-response') return 'openai-compatible';
  return undefined;
}

export function getRealtimeVoiceVendor(provider: Provider) {
  const vendor = getProviderVoiceVendor(provider);
  const preset = provider.presetProviderId ?? provider.id;
  if ((vendor === 'openai' && preset === 'openai') || (vendor === 'gemini' && preset === 'gemini'))
    return vendor;
  return vendor === 'volcengine' && preset === 'volcengine-speech' ? vendor : undefined;
}

export function supportsCloudVoiceModel(
  vendor: VoiceVendorId | undefined,
  model: Model,
  capability: CloudVoiceCapability,
): boolean {
  if (!vendor) return false;
  const id = (model.apiModelId ?? model.modelId).toLowerCase();
  switch (capability) {
    case 'dictation':
      return (
        (vendor === 'openai' || vendor === 'openai-compatible') &&
        !(vendor === 'openai' && /^gpt-live-transcribe(?:$|-)/.test(id)) &&
        !isRealtimeModel(model) &&
        isSpeechToTextModel(model)
      );
    case 'speech':
      return (
        vendor !== 'gemini' &&
        !(vendor === 'elevenlabs' && /^scribe/i.test(id)) &&
        !isRealtimeModel(model) &&
        !model.outputModalities?.includes(MODALITY.TEXT) &&
        isAudioGenerationModel(model)
      );
    case 'realtime':
      return (
        (vendor === 'openai' || vendor === 'gemini' || vendor === 'volcengine') &&
        !/^gpt-realtime-(?:whisper|translate)(?:$|-)/.test(id) &&
        !/^gemini-[\w.-]+-transcribe-live(?:$|-)/.test(id) &&
        isRealtimeModel(model)
      );
  }
}

/** Model pull and provider setup both admit the same voice capabilities. */
export function supportsAnyCloudVoiceModel(provider: Provider, model: Model): boolean {
  const vendor = getProviderVoiceVendor(provider);
  return (
    supportsCloudVoiceModel(vendor, model, 'dictation') ||
    supportsCloudVoiceModel(vendor, model, 'speech') ||
    supportsCloudVoiceModel(getRealtimeVoiceVendor(provider), model, 'realtime')
  );
}

/** Older registry records described realtime models as audio-capable chat models. */
export function projectRealtimeVoiceModel(model: Model, preset: string): Model {
  const vendor = getPresetVoiceVendor(preset);
  if (vendor !== 'openai' && vendor !== 'gemini' && vendor !== 'volcengine') return model;
  if (!classifyVoiceModel(vendor, model.apiModelId ?? model.modelId).includes('realtime-s2s'))
    return model;
  return {
    ...model,
    capabilities: [MODEL_CAPABILITY.REALTIME],
    inputModalities: [MODALITY.AUDIO],
    outputModalities: [MODALITY.AUDIO],
    supportsStreaming: true,
  };
}
