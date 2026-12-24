import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useFocusEffect } from 'expo-router';
import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';

import { queryKeys, useBackendModule, usePreference } from '@/frontend/data';
import { refreshVoiceQueries } from '@/frontend/data/voice/refreshVoiceQueries';
import { VOICE_ENGINE_PREFERENCE, type VoiceCapability } from '@/shared/contracts/voice';

import { SettingsScrollPage } from '../components/SettingsScrollPage';
import { BackgroundReadingSetting } from './components/BackgroundReadingSetting';
import { OfflineModelSetting } from './components/OfflineModelSetting';
import { RealtimeCallSettings } from './components/RealtimeCallSettings';
import { RecognitionLanguageSetting } from './components/RecognitionLanguageSetting';
import { SpeechVoiceSetting } from './components/SpeechVoiceSetting';
import { VoiceEngineSection } from './components/VoiceEngineSection';
import { useCloudVoiceModels } from './hooks/useCloudVoiceModels';

function useEffectiveEngine(capability: VoiceCapability) {
  const voice = useBackendModule('voice');
  const [selected] = usePreference(VOICE_ENGINE_PREFERENCE[capability]);
  const automatic = useQuery({
    queryKey: queryKeys.voice.effectiveEngine(capability, selected),
    queryFn: ({ signal }) => voice.getEffectiveEngine(capability, { signal }),
    enabled: capability === 'speech' && selected === null,
  });
  return selected ?? automatic.data;
}

/** Keep each engine's controls beside its corresponding capability. */
export default function VoiceSettingsScreen() {
  const { t } = useTranslation();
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
  const cloudModels = useCloudVoiceModels();

  return (
    <SettingsScrollPage gap="section" headerProps={{ title: t('settings.voice.title') }}>
      <VoiceEngineSection
        capability="dictation"
        cloudModels={cloudModels.dictation}
        effectiveEngine={dictationEngine ?? null}
      >
        {dictationEngine && dictationEngine !== 'sensevoice' && dictationEngine !== 'deepseek' ? (
          <RecognitionLanguageSetting capability="dictation" />
        ) : null}
        {dictationEngine === 'sensevoice' ? <OfflineModelSetting /> : null}
      </VoiceEngineSection>
      <VoiceEngineSection capability="transcription" effectiveEngine={transcriptionEngine ?? null}>
        {transcriptionEngine === 'system' ? (
          <RecognitionLanguageSetting capability="transcription" />
        ) : null}
        {transcriptionEngine === 'sensevoice' && dictationEngine !== 'sensevoice' ? (
          <OfflineModelSetting />
        ) : null}
      </VoiceEngineSection>
      <VoiceEngineSection
        capability="speech"
        cloudModels={cloudModels.speech}
        effectiveEngine={speechEngine ?? null}
      >
        {speechEngine ? <SpeechVoiceSetting engine={speechEngine} key={speechEngine} /> : null}
        <BackgroundReadingSetting />
      </VoiceEngineSection>
      <RealtimeCallSettings catalog={cloudModels} />
    </SettingsScrollPage>
  );
}
