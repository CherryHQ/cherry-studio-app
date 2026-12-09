import { BottomSheet, Section, useToast } from '@cherrystudio/ui/components';
import { useQueries, useQueryClient } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Platform, ScrollView } from 'react-native';

import { ProviderCredentialsLink } from '@/frontend/components/ProviderCredentialsLink';
import { useBackendModule, usePreference } from '@/frontend/data';
import { useDictationSetup } from '@/frontend/hooks/useDictationSetup';
import {
  VOICE_ENGINE_PREFERENCE,
  type VoiceEngineId,
  type VoiceVendorId,
} from '@/shared/contracts/voice';

import { CloudModelSetting } from './CloudModelSetting';
import { VOICE_ENGINES_BY_CAPABILITY, VOICE_VENDOR_SETTINGS } from './voiceSettingsCatalog';

function engineLabelKey(engine: VoiceEngineId) {
  if (engine === 'system') return 'settings.voice.engine.system';
  if (engine === 'sensevoice') return 'settings.voice.engine.sensevoice';
  return VOICE_VENDOR_SETTINGS[engine].labelKey;
}

/** Unsupported engines stay visible but cannot be chosen, so the device limit is explained. */
export function VoiceEngineSection({
  capability,
  effectiveEngine,
  onConfigure,
  children,
}: {
  capability: 'dictation' | 'transcription' | 'speech';
  effectiveEngine: VoiceEngineId | null;
  onConfigure: (vendor: VoiceVendorId) => void;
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
  const engines: readonly VoiceEngineId[] = VOICE_ENGINES_BY_CAPABILITY[capability];
  const engineLabel = t(
    capability === 'speech' ? 'settings.voice.speech.engine' : 'settings.voice.engine.title',
  );
  const [, setSelected] = usePreference(VOICE_ENGINE_PREFERENCE[capability]);
  const statuses = useQueries({
    queries: engines.map((engine) => ({
      queryKey: ['voice', 'engine-status', capability, engine, language, appLanguage],
      queryFn: ({ signal }) => voice.getEngineStatus(capability, engine, { signal }),
    })),
  });
  const engineStatus = (engine: VoiceEngineId) => statuses[engines.indexOf(engine)];
  const cloudVendor =
    effectiveEngine && effectiveEngine !== 'system' && effectiveEngine !== 'sensevoice'
      ? effectiveEngine
      : null;
  const needsService = cloudVendor && engineStatus(cloudVendor)?.data === 'needs-service';
  const describe = (engine: VoiceEngineId) => {
    const query = engineStatus(engine);
    const status = query?.data;
    if (query?.isError) return t('voice.error.failed');
    if (status === 'needs-service')
      return t(
        engine === 'deepseek' ? 'deepseek.setupRequired' : 'voice.error.serviceNotConfigured',
      );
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
  const select = (engine: VoiceEngineId | null) => {
    void setSelected(engine)
      .then(() => queryClient.invalidateQueries({ queryKey: ['voice'] }))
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
            effectiveEngine ? t(engineLabelKey(effectiveEngine)) : t('settings.voice.engine.off')
          }
        />
        {cloudVendor === 'deepseek' && needsService ? (
          <ProviderCredentialsLink providerId="deepseek" providerName="DeepSeek" />
        ) : null}
        {cloudVendor && cloudVendor !== 'deepseek' && needsService ? (
          <Section.Item
            label={t('settings.voice.services.configure')}
            onPress={() => onConfigure(cloudVendor)}
          />
        ) : null}
        {cloudVendor && cloudVendor !== 'deepseek' && engines.includes(cloudVendor) ? (
          <CloudModelSetting capability={capability} vendorId={cloudVendor} />
        ) : null}
        {children}
        {capability === 'transcription' &&
        (effectiveEngine === 'system' || effectiveEngine === 'sensevoice') ? (
          <Section.Item
            description={
              effectiveEngine === 'system'
                ? t('settings.voice.transcription.description')
                : undefined
            }
            label={t('settings.voice.transcription.offline')}
          />
        ) : null}
        {capability === 'dictation' && effectiveEngine === 'system' && Platform.OS === 'android' ? (
          <Section.Item
            label={t('settings.voice.dictation.systemSettings')}
            onPress={() => showDictationSetup(engineStatus('system')?.data)}
            testID="settings-voice-dictation-system-settings"
          />
        ) : null}
      </Section>
      <BottomSheet
        onClose={() => setIsPickerOpen(false)}
        open={isPickerOpen}
        size="medium"
        title={engineLabel}
      >
        <ScrollView contentContainerClassName="pt-2" showsVerticalScrollIndicator={false}>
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
                description={describe(engine)}
                disabled={
                  engineStatus(engine)?.isPending || engineStatus(engine)?.data === 'unsupported'
                }
                key={engine}
                label={t(engineLabelKey(engine))}
                onPress={() => {
                  select(engine);
                  setIsPickerOpen(false);
                }}
                selected={effectiveEngine === engine}
                testID={`settings-voice-${capability}-${engine}`}
              />
            ))}
          </Section>
        </ScrollView>
      </BottomSheet>
    </>
  );
}
