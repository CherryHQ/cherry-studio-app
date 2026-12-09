import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useBackendModule, usePreference } from '@/frontend/data';
import {
  VOICE_ENGINE_PREFERENCE,
  type VoiceCapability,
  type VoiceVendorId,
} from '@/shared/contracts/voice';

import { SettingsScrollPage } from '../components/SettingsScrollPage';
import { BackgroundReadingSetting } from './components/BackgroundReadingSetting';
import { OfflineModelSetting } from './components/OfflineModelSetting';
import { RecognitionLanguageSetting } from './components/RecognitionLanguageSetting';
import { SpeechVoiceSetting } from './components/SpeechVoiceSetting';
import { VoiceCallSettingsSection } from './components/VoiceCallSettingsSection';
import { VoiceCredentialSheet } from './components/VoiceCredentialSheet';
import { VoiceEngineSection } from './components/VoiceEngineSection';
import { VoiceServicesSection } from './components/VoiceServicesSection';
import { VOICE_ENGINES_BY_CAPABILITY } from './components/voiceSettingsCatalog';

function useEffectiveEngine(capability: VoiceCapability) {
  const voice = useBackendModule('voice');
  const [selected] = usePreference(VOICE_ENGINE_PREFERENCE[capability]);
  return useQuery({
    queryKey: ['voice', 'effective-engine', capability, selected],
    queryFn: ({ signal }) => voice.getEffectiveEngine(capability, { signal }),
    // Keep the current engine's controls until the new choice resolves instead of blanking them.
    placeholderData: keepPreviousData,
  }).data;
}

/** Keep each engine's controls beside its corresponding capability. */
export default function VoiceSettingsScreen() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  // Installed system services and voices can change while the user is in device settings.
  useFocusEffect(
    useCallback(() => {
      void queryClient.invalidateQueries({ queryKey: ['voice'] });
    }, [queryClient]),
  );
  const dictationEngine = useEffectiveEngine('dictation');
  const transcriptionEngine = useEffectiveEngine('transcription');
  const speechEngine = useEffectiveEngine('speech');
  const speechVoiceEngine = VOICE_ENGINES_BY_CAPABILITY.speech.find(
    (engine) => engine === speechEngine,
  );
  const [credentialEditor, setCredentialEditor] = useState<{
    vendorId: VoiceVendorId;
    open: boolean;
  } | null>(null);
  const configure = (vendorId: VoiceVendorId) => setCredentialEditor({ vendorId, open: true });

  return (
    <SettingsScrollPage contentClassName="gap-6" headerProps={{ title: t('settings.voice.title') }}>
      <VoiceEngineSection
        capability="dictation"
        effectiveEngine={dictationEngine ?? null}
        onConfigure={configure}
      >
        {dictationEngine === 'system' ? (
          <RecognitionLanguageSetting capability="dictation" />
        ) : null}
        {dictationEngine === 'sensevoice' ? <OfflineModelSetting /> : null}
      </VoiceEngineSection>
      <VoiceEngineSection
        capability="transcription"
        effectiveEngine={transcriptionEngine ?? null}
        onConfigure={configure}
      >
        {transcriptionEngine === 'system' ? (
          <RecognitionLanguageSetting capability="transcription" />
        ) : null}
        {transcriptionEngine === 'sensevoice' && dictationEngine !== 'sensevoice' ? (
          <OfflineModelSetting />
        ) : null}
      </VoiceEngineSection>
      <VoiceEngineSection
        capability="speech"
        effectiveEngine={speechEngine ?? null}
        onConfigure={configure}
      >
        {speechVoiceEngine ? (
          <SpeechVoiceSetting engine={speechVoiceEngine} key={speechVoiceEngine} />
        ) : null}
        <BackgroundReadingSetting />
      </VoiceEngineSection>
      <VoiceCallSettingsSection />
      <VoiceServicesSection onConfigure={configure} />
      {credentialEditor ? (
        <VoiceCredentialSheet
          key={credentialEditor.vendorId}
          onClose={() => setCredentialEditor({ ...credentialEditor, open: false })}
          onClosed={() => setCredentialEditor((current) => (current?.open ? current : null))}
          open={credentialEditor.open}
          vendorId={credentialEditor.vendorId}
        />
      ) : null}
    </SettingsScrollPage>
  );
}
