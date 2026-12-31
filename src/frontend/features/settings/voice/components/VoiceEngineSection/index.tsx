import { BottomSheet, Section, useToast } from '@cherrystudio/ui/components';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { Platform } from 'react-native';

import { ProviderCredentialsLink } from '@/frontend/components/ProviderCredentialsLink';
import { queryKeys, useBackendModule, usePreference } from '@/frontend/data';
import { refreshVoiceQueries } from '@/frontend/data/voice/refreshVoiceQueries';
import { useDictationSetup } from '@/frontend/hooks/useDictationSetup';
import { useI18n } from '@/frontend/i18n';
import { voiceErrorCodeLabelKey } from '@/frontend/utils/voiceErrorLabel';
import {
  isVoiceModelFailure,
  VOICE_ENGINE_DEFINITIONS,
  VOICE_ENGINE_PREFERENCE,
  voiceEngineLabelKey,
  voiceEnginesForCapability,
  voiceProvider,
  type VoiceEngineId,
  type VoiceEngineStatus,
} from '@/shared/contracts/voice';

/** Unsupported engines stay visible but cannot be chosen, so the device limit is explained. */
export function VoiceEngineSection({
  capability,
  effectiveEngine,
  children,
}: {
  capability: 'dictation' | 'transcription' | 'speech';
  effectiveEngine: VoiceEngineId | null;
  children?: ReactNode;
}) {
  const { t } = useI18n();
  const { toast } = useToast();
  const voice = useBackendModule('voice');
  const queryClient = useQueryClient();
  const [appLanguage] = usePreference('app.language');
  const [language] = usePreference(
    capability === 'dictation'
      ? 'feature.voice.dictation_language'
      : capability === 'transcription'
        ? 'feature.voice.transcription_language'
        : 'app.language',
  );
  const showDictationSetup = useDictationSetup();
  const [isPickerOpen, setIsPickerOpen] = useState(false);
  const engines = voiceEnginesForCapability(capability);
  const provider = effectiveEngine ? voiceProvider(effectiveEngine) : undefined;
  const isSystem = effectiveEngine && VOICE_ENGINE_DEFINITIONS[effectiveEngine].setup === 'system';
  const engineLabel = t(
    capability === 'speech' ? 'settings.voice.speech.engine' : 'settings.voice.engine.title',
  );
  const [, setSelected] = usePreference(VOICE_ENGINE_PREFERENCE[capability]);
  const statuses = useQuery({
    queryKey: queryKeys.voice.engineStatuses(capability, language, appLanguage),
    queryFn: async ({ signal }) =>
      Object.fromEntries(
        await Promise.all(
          engines.map(
            async (engine) =>
              [engine, await voice.getEngineStatus(capability, engine, { signal })] as const,
          ),
        ),
      ) as Partial<Record<VoiceEngineId, VoiceEngineStatus>>,
    placeholderData: keepPreviousData,
    staleTime: 0,
    networkMode: 'always',
  });
  const describe = (engine: VoiceEngineId, picker = false) => {
    const status = statuses.data?.[engine];
    const definition = VOICE_ENGINE_DEFINITIONS[engine];
    if (isVoiceModelFailure(status))
      return picker || capability !== 'speech' ? t(voiceErrorCodeLabelKey(status)) : undefined;
    if (status === 'needs-model') {
      if (picker) return t('settings.voice.model.notDownloaded');
      // A missing speech voice is explained by the voice selector directly below.
      return capability === 'speech' ? undefined : t('settings.voice.model.required');
    }
    if (status === 'needs-service' && definition.setup === 'provider')
      return t(definition.provider.setupMessage);
    if (status === 'needs-setup')
      return t(
        capability === 'transcription'
          ? 'voice.error.offlineRecognitionUnavailable'
          : 'settings.voice.dictation.setupRequired',
      );
    if (status === 'unsupported' && capability === 'transcription' && definition.setup === 'system')
      return t('voice.error.unsupported');
    if (status === 'unsupported')
      return t(
        definition.setup === 'system' && capability === 'dictation'
          ? 'settings.voice.dictation.systemUnavailable'
          : 'settings.voice.engine.unavailable',
      );
    return undefined;
  };
  const select = (engine: VoiceEngineId | null) => {
    if (capability === 'transcription' && engine === null) return;
    void setSelected(engine)
      .then(() => refreshVoiceQueries(queryClient))
      .catch(() => {
        toast.show({ label: t('settings.voice.saveFailed'), variant: 'danger' });
      });
  };
  return (
    <>
      <Section
        title={t(
          capability === 'dictation'
            ? 'settings.voice.dictation.title'
            : capability === 'transcription'
              ? 'settings.voice.transcription.title'
              : 'settings.voice.speech.title',
        )}
      >
        <Section.SelectItem
          description={effectiveEngine ? describe(effectiveEngine) : undefined}
          label={engineLabel}
          onPress={() => setIsPickerOpen(true)}
          testID={`settings-voice-${capability}-engine`}
          value={
            effectiveEngine
              ? t(voiceEngineLabelKey(effectiveEngine))
              : t('settings.voice.engine.off')
          }
        />
        {children}
        {provider ? (
          <ProviderCredentialsLink providerId={provider.id} providerName={provider.name} />
        ) : null}
        {capability === 'transcription' && isSystem ? (
          <Section.Item
            description={t('settings.voice.transcription.description')}
            label={t('settings.voice.transcription.offline')}
          />
        ) : null}
        {capability === 'dictation' && isSystem && effectiveEngine && Platform.OS === 'android' ? (
          <Section.Item
            label={t('settings.voice.dictation.systemSettings')}
            onPress={() => showDictationSetup(statuses.data?.[effectiveEngine])}
            testID="settings-voice-dictation-system-settings"
          />
        ) : null}
      </Section>
      <BottomSheet
        onClose={() => setIsPickerOpen(false)}
        open={isPickerOpen}
        size={capability === 'speech' ? 'medium' : 'compact'}
        title={engineLabel}
      >
        <Section variant="plain">
          {capability === 'dictation' ? (
            <Section.RadioItem
              label={t('settings.voice.engine.off')}
              onPress={() => {
                select(null);
                setIsPickerOpen(false);
              }}
              selected={effectiveEngine === null}
              testID="settings-voice-dictation-off"
            />
          ) : null}
          {engines.map((engine) => (
            <Section.RadioItem
              description={describe(engine, true)}
              disabled={!statuses.data || statuses.data[engine] === 'unsupported'}
              key={engine}
              label={t(voiceEngineLabelKey(engine))}
              onPress={() => {
                select(engine);
                setIsPickerOpen(false);
              }}
              selected={effectiveEngine === engine}
              testID={`settings-voice-${capability}-${engine}`}
            />
          ))}
        </Section>
      </BottomSheet>
    </>
  );
}
