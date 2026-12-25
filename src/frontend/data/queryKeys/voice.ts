import type { VoiceCapability, VoiceEngineId, VoiceSelectionId } from '@/shared/contracts/voice';
import type { LanguageVarious } from '@/shared/data/preference';
import type { UniqueModelId } from '@/shared/data/types/model';

const root = ['voice'] as const;

export const voiceQueryKeys = {
  all: () => root,
  effectiveEngine: (capability: VoiceCapability, engine: VoiceSelectionId | null) =>
    [...root, 'effective-engine', capability, engine] as const,
  engineStatus: (capability: VoiceCapability, engine: VoiceSelectionId | undefined) =>
    [...root, 'engine-status', capability, engine] as const,
  engineStatuses: (
    capability: VoiceCapability,
    language: LanguageVarious | null,
    appLanguage: LanguageVarious | null,
  ) => [...root, 'engine-status', capability, language, appLanguage] as const,
  transcriptionStatus: (
    engine: VoiceEngineId,
    language: LanguageVarious | null,
    appLanguage: LanguageVarious | null,
  ) => [...root, 'transcription-status', engine, language, appLanguage] as const,
  voices: (engine: VoiceSelectionId, language: string | undefined) =>
    [...root, 'voices', engine, language] as const,
  realtimeVoices: (modelId: UniqueModelId | null) => [...root, 'realtime-voices', modelId] as const,
};
