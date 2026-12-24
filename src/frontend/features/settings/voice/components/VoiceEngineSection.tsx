import { BottomSheet, Section, useToast } from '@cherrystudio/ui/components';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Platform } from 'react-native';

import { ProviderCredentialsLink } from '@/frontend/components/ProviderCredentialsLink';
import {
  queryKeys,
  useBackendModule,
  useMultiplePreferences,
  usePreference,
} from '@/frontend/data';
import { refreshVoiceQueries } from '@/frontend/data/voice/refreshVoiceQueries';
import { useDictationSetup } from '@/frontend/hooks/useDictationSetup';
import {
  VOICE_ENGINE_DEFINITIONS,
  VOICE_ENGINE_PREFERENCE,
  VOICE_ENGINES,
  voiceEnginesForCapability,
  type VoiceEngineId,
  type VoiceEngineStatus,
  type VoiceSelectionId,
} from '@/shared/contracts/voice';
import { isUniqueModelId, parseUniqueModelId } from '@/shared/data/types/model';

import type { CloudVoiceModelOption } from '../hooks/useCloudVoiceModels';

const EMPTY_MODELS: readonly CloudVoiceModelOption[] = [];
const ENGINE_PREFERENCES = {
  ...VOICE_ENGINE_PREFERENCE,
  speechVoice: 'feature.voice.speech_voice_id',
} as const;

/** Unsupported engines stay visible but cannot be chosen, so the device limit is explained. */
export function VoiceEngineSection({
  capability,
  effectiveEngine,
  cloudModels = EMPTY_MODELS,
  children,
}: {
  capability: 'dictation' | 'transcription' | 'speech';
  effectiveEngine: VoiceSelectionId | null;
  cloudModels?: readonly CloudVoiceModelOption[];
  children?: ReactNode;
}) {
  const { t } = useTranslation();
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
  const hasCloudModels = cloudModels.length > 0;
  const engines = voiceEnginesForCapability(capability);
  const localOptions = engines.filter((engine) => !hasCloudModels || engine !== 'deepseek');
  const isProviderEngine =
    effectiveEngine !== null &&
    !isUniqueModelId(effectiveEngine) &&
    VOICE_ENGINE_DEFINITIONS[effectiveEngine].setup === 'provider';
  const engineLabel = t(
    capability === 'speech' ? 'settings.voice.speech.engine' : 'settings.voice.engine.title',
  );
  const [, setSelected] = useMultiplePreferences(ENGINE_PREFERENCES);
  const selectedModel = cloudModels.find((option) => option.value === effectiveEngine);
  const isCloudSelection = isUniqueModelId(effectiveEngine);
  const statuses = useQuery({
    queryKey: queryKeys.voice.engineStatuses(capability, language, appLanguage),
    queryFn: async ({ signal }) =>
      Object.fromEntries(
        await Promise.all(
          VOICE_ENGINES.map(
            async (engine) =>
              [engine, await voice.getEngineStatus(capability, engine, { signal })] as const,
          ),
        ),
      ) as Record<VoiceEngineId, VoiceEngineStatus>,
    placeholderData: keepPreviousData,
    staleTime: 0,
  });
  const describe = (engine: VoiceEngineId) => {
    const status = statuses.data?.[engine];
    if (status === 'needs-service') return t('deepseek.setupRequired');
    if (status === 'needs-setup')
      return t(
        capability === 'transcription'
          ? 'voice.error.offlineRecognitionUnavailable'
          : 'settings.voice.dictation.setupRequired',
      );
    if (status === 'unsupported' && capability === 'transcription' && engine === 'system')
      return t('voice.error.unsupported');
    if (status === 'unsupported')
      return t(
        engine === 'system' && capability === 'dictation'
          ? 'settings.voice.dictation.systemUnavailable'
          : 'settings.voice.engine.unavailable',
      );
    return undefined;
  };
  const select = (engine: VoiceSelectionId | null) => {
    setIsPickerOpen(false);
    if (engine === effectiveEngine) return;
    const save =
      capability === 'transcription'
        ? engine && !isUniqueModelId(engine) && setSelected({ transcription: engine })
        : capability === 'speech'
          ? setSelected({ speech: engine, speechVoice: '' })
          : setSelected({ dictation: engine });
    if (!save) return;
    void save
      .then(() => refreshVoiceQueries(queryClient))
      .catch(() => {
        toast.show({ label: t('settings.voice.saveFailed'), variant: 'danger' });
      });
  };
  const renderEngineOption = (engine: VoiceEngineId) => (
    <Section.RadioItem
      description={describe(engine)}
      disabled={!statuses.data || statuses.data[engine] === 'unsupported'}
      key={engine}
      label={t(`settings.voice.engine.${engine}`)}
      onPress={() => select(engine)}
      selected={effectiveEngine === engine}
      testID={`settings-voice-${capability}-${engine}`}
    />
  );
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
          description={
            isCloudSelection
              ? (selectedModel?.description ?? t('settings.voice.cloud.unavailable'))
              : effectiveEngine
                ? describe(effectiveEngine)
                : undefined
          }
          label={engineLabel}
          onPress={() => setIsPickerOpen(true)}
          testID={`settings-voice-${capability}-engine`}
          value={
            isCloudSelection
              ? (selectedModel?.label ?? parseUniqueModelId(effectiveEngine).modelId)
              : effectiveEngine
                ? t(`settings.voice.engine.${effectiveEngine}`)
                : t('settings.voice.engine.off')
          }
        />
        {children}
        {isProviderEngine ? (
          <ProviderCredentialsLink providerId="deepseek" providerName="DeepSeek" />
        ) : null}
        {isCloudSelection && selectedModel ? (
          <ProviderCredentialsLink
            providerId={parseUniqueModelId(effectiveEngine).providerId}
            providerName={selectedModel.description}
          />
        ) : null}
        {capability === 'transcription' && !isProviderEngine ? (
          <Section.Item
            description={t('settings.voice.transcription.description')}
            label={t('settings.voice.transcription.offline')}
          />
        ) : null}
        {capability === 'dictation' && effectiveEngine === 'system' && Platform.OS === 'android' ? (
          <Section.Item
            label={t('settings.voice.dictation.systemSettings')}
            onPress={() => showDictationSetup(statuses.data?.system)}
            testID="settings-voice-dictation-system-settings"
          />
        ) : null}
      </Section>
      <BottomSheet
        onClose={() => setIsPickerOpen(false)}
        open={isPickerOpen}
        size={hasCloudModels ? 'medium' : 'compact'}
        title={engineLabel}
      >
        <Section
          title={hasCloudModels ? t('settings.voice.engine.local') : undefined}
          variant="plain"
        >
          {capability === 'dictation' ? (
            <Section.RadioItem
              label={t('settings.voice.engine.off')}
              onPress={() => select(null)}
              selected={effectiveEngine === null}
              testID="settings-voice-dictation-off"
            />
          ) : null}
          {localOptions.map(renderEngineOption)}
        </Section>
        {hasCloudModels ? (
          <Section title={t('settings.voice.engine.cloud')} variant="plain">
            {renderEngineOption('deepseek')}
            {cloudModels.map((model) => (
              <Section.RadioItem
                description={model.description}
                key={model.value}
                label={model.label}
                onPress={() => select(model.value)}
                selected={effectiveEngine === model.value}
              />
            ))}
          </Section>
        ) : null}
      </BottomSheet>
    </>
  );
}
