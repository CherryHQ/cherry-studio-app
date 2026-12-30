import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { useFocusEffect } from 'expo-router';
import { useCallback } from 'react';

import { SettingsScrollPage } from '@/frontend/components/SettingsScrollPage';
import { queryKeys, useBackendModule, usePreference } from '@/frontend/data';
import { refreshVoiceQueries } from '@/frontend/data/voice/refreshVoiceQueries';
import { useI18n } from '@/frontend/i18n';
import {
  VOICE_ENGINE_DEFINITIONS,
  isSpeechEngine,
  VOICE_ENGINE_PREFERENCE,
  type VoiceCapability,
} from '@/shared/contracts/voice';

import { BackgroundReadingSetting } from './components/BackgroundReadingSetting';
import { OfflineModelSetting } from './components/OfflineModelSetting';
import { RecognitionLanguageSetting } from './components/RecognitionLanguageSetting';
import { SpeechVoiceSetting } from './components/SpeechVoiceSetting';
import { VoiceEngineSection } from './components/VoiceEngineSection';

function useEffectiveEngine(capability: VoiceCapability) {
  const voice = useBackendModule('voice');
  const [selected] = usePreference(VOICE_ENGINE_PREFERENCE[capability]);
  return useQuery({
    queryKey: queryKeys.voice.effectiveEngine(capability, selected),
    queryFn: ({ signal }) => voice.getEffectiveEngine(capability, { signal }),
    // Keep the current engine's controls until the new choice resolves instead of blanking them.
    placeholderData: keepPreviousData,
    networkMode: 'always',
  }).data;
}

/** Keep each engine's controls beside its corresponding capability. */
export function VoiceSettingsScreen() {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  // Installed system services and voices can change while the user is in device settings.
  useFocusEffect(
    useCallback(() => {
      void refreshVoiceQueries(queryClient);
    }, [queryClient]),
  );
  const dictationEngine = useEffectiveEngine('dictation');
  const transcriptionEngine = useEffectiveEngine('transcription');
  const speechEngine = useEffectiveEngine('speech');

  return (
    <SettingsScrollPage gap="section" headerProps={{ title: t('settings.voice.title') }}>
      <VoiceEngineSection capability="dictation" effectiveEngine={dictationEngine ?? null}>
        {dictationEngine && VOICE_ENGINE_DEFINITIONS[dictationEngine].setup === 'system' ? (
          <RecognitionLanguageSetting capability="dictation" />
        ) : null}
      </VoiceEngineSection>
      <VoiceEngineSection capability="transcription" effectiveEngine={transcriptionEngine ?? null}>
        {transcriptionEngine && VOICE_ENGINE_DEFINITIONS[transcriptionEngine].setup === 'system' ? (
          <RecognitionLanguageSetting capability="transcription" />
        ) : null}
      </VoiceEngineSection>
      <VoiceEngineSection capability="speech" effectiveEngine={speechEngine ?? null}>
        {speechEngine && isSpeechEngine(speechEngine) ? (
          <SpeechVoiceSetting engine={speechEngine} key={speechEngine} />
        ) : null}
        <BackgroundReadingSetting />
      </VoiceEngineSection>
      <OfflineModelSetting />
    </SettingsScrollPage>
  );
}
