import { OptionPickerBottomSheet, Section, useToast } from '@cherrystudio/ui/components';
import { getRealtimeCapabilities } from '@cherrystudio/voice-runtime/catalog';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { queryKeys, useBackendModule, useMultiplePreferences } from '@/frontend/data';
import type {
  RealtimeAudioRoute,
  RealtimeNoiseReduction,
  RealtimeVadEagerness,
} from '@/shared/contracts/voice';
import { parseUniqueModelId, type UniqueModelId } from '@/shared/data/types/model';
import { APP_LANGUAGES } from '@/shared/utils/languages';

import type { useCloudVoiceModels } from '../hooks/useCloudVoiceModels';
import { speechVoiceOptions } from './speechVoiceOptions';

const PREFERENCES = {
  model: 'feature.voice.realtime_model_id',
  voice: 'feature.voice.realtime_voice_id',
  route: 'feature.voice.realtime_audio_route',
  delegate: 'feature.voice.realtime_delegate_work',
  language: 'feature.voice.realtime_language',
  vad: 'feature.voice.realtime_vad_eagerness',
  noiseReduction: 'feature.voice.realtime_noise_reduction',
} as const;

const CALL_LANGUAGES = [...new Set(APP_LANGUAGES.map(({ value }) => value.split('-')[0] ?? value))];

export function RealtimeCallSettings({
  catalog,
}: {
  catalog: Pick<
    ReturnType<typeof useCloudVoiceModels>,
    'realtime' | 'loading' | 'error' | 'refresh'
  >;
}) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const voice = useBackendModule('voice');
  const [settings, save] = useMultiplePreferences(PREFERENCES);
  const [picker, setPicker] = useState<
    'model' | 'voice' | 'route' | 'language' | 'vad' | 'noise' | null
  >(null);
  const modelId = settings.model;
  const model = catalog.realtime.find((option) => option.value === modelId);
  const capabilities = model
    ? getRealtimeCapabilities(model.vendor, parseUniqueModelId(model.value).modelId)
    : undefined;
  const voices = useQuery({
    queryKey: queryKeys.voice.realtimeVoices(modelId),
    queryFn: ({ signal }) =>
      modelId ? voice.listVoices(modelId, { capability: 'realtime', signal }) : [],
    enabled: !!model,
  });
  const modelOptions = [
    { value: '' as const, label: t('settings.voice.engine.off') },
    ...catalog.realtime,
  ];
  const voiceOptions = [
    { value: '', label: t('settings.voice.cloud.defaultVoice') },
    ...speechVoiceOptions(voices.data ?? []),
  ];
  const routeOptions: { value: RealtimeAudioRoute; label: string }[] = [
    { value: 'earpiece', label: t('settings.voice.realtime.earpiece') },
    { value: 'speaker', label: t('settings.voice.realtime.speaker') },
  ];
  const languageOptions = [
    { value: '', label: t('settings.voice.followAppLanguage') },
    { value: 'auto', label: t('settings.voice.realtime.languageAuto') },
    ...CALL_LANGUAGES.map((code) => ({
      value: code,
      label: APP_LANGUAGES.find((item) => item.value.startsWith(`${code}-`))?.label ?? code,
    })),
  ];
  const vadOptions: { value: RealtimeVadEagerness; label: string }[] = [
    { value: 'low', label: t('settings.voice.realtime.vadLow') },
    { value: 'auto', label: t('settings.voice.realtime.vadAuto') },
    { value: 'high', label: t('settings.voice.realtime.vadHigh') },
  ];
  const noiseOptions: { value: RealtimeNoiseReduction; label: string }[] = [
    { value: 'near_field', label: t('settings.voice.realtime.nearField') },
    { value: 'far_field', label: t('settings.voice.realtime.farField') },
  ];

  const close = () => setPicker(null);
  const change = (next: Parameters<typeof save>[0]) => {
    void save(next).catch(() => {
      toast.show({ label: t('settings.voice.saveFailed'), variant: 'danger' });
    });
  };
  return (
    <>
      <Section title={t('settings.voice.realtime.title')}>
        <Section.SelectItem
          label={t('settings.voice.realtime.model')}
          value={
            model?.label ?? (modelId ? parseUniqueModelId(modelId).modelId : modelOptions[0]?.label)
          }
          description={
            model?.description ??
            (catalog.error
              ? t('settings.voice.cloud.loadModelsFailed')
              : !catalog.loading && modelId
                ? t('settings.voice.cloud.unavailable')
                : !catalog.loading && !catalog.realtime.length
                  ? t('settings.voice.realtime.noModels')
                  : undefined)
          }
          onPress={() => {
            if (catalog.error) void catalog.refresh();
            else setPicker('model');
          }}
          testID="settings-voice-realtime-model"
        />
        {model ? (
          <Section.SelectItem
            label={t('settings.voice.voice')}
            value={
              voiceOptions.find((option) => option.value === settings.voice)?.label ??
              settings.voice
            }
            description={voices.isError ? t('settings.voice.loadVoicesFailed') : undefined}
            disabled={voices.isLoading}
            onPress={() => {
              if (voices.isError) void voices.refetch();
              else setPicker('voice');
            }}
            testID="settings-voice-realtime-voice"
          />
        ) : null}
        {capabilities?.supportsLanguage ? (
          <Section.SelectItem
            label={t('settings.voice.realtime.language')}
            value={
              languageOptions.find((option) => option.value === settings.language)?.label ??
              settings.language
            }
            onPress={() => setPicker('language')}
            testID="settings-voice-realtime-language"
          />
        ) : null}
        {capabilities?.supportsVadEagerness ? (
          <Section.SelectItem
            label={t('settings.voice.realtime.vadSensitivity')}
            value={vadOptions.find((option) => option.value === settings.vad)?.label}
            onPress={() => setPicker('vad')}
            testID="settings-voice-realtime-vad"
          />
        ) : null}
        {capabilities?.supportsNoiseReduction ? (
          <Section.SelectItem
            label={t('settings.voice.realtime.noiseReduction')}
            value={noiseOptions.find((option) => option.value === settings.noiseReduction)?.label}
            onPress={() => setPicker('noise')}
            testID="settings-voice-realtime-noise"
          />
        ) : null}
        <Section.SelectItem
          label={t('settings.voice.realtime.audioRoute')}
          value={routeOptions.find((option) => option.value === settings.route)?.label}
          onPress={() => setPicker('route')}
          testID="settings-voice-realtime-route"
        />
        <Section.SwitchItem
          label={t('settings.voice.realtime.delegate')}
          description={t('settings.voice.realtime.delegateDescription')}
          value={settings.delegate}
          onValueChange={(delegate) => change({ delegate })}
          testID="settings-voice-realtime-delegate"
        />
      </Section>
      <OptionPickerBottomSheet<UniqueModelId | ''>
        onClose={close}
        onValueChange={(value) => {
          const nextModel = value || null;
          if (nextModel !== modelId) change({ model: nextModel, voice: '' });
        }}
        open={picker === 'model'}
        options={modelOptions}
        selectedValue={modelId ?? ''}
        size="medium"
        title={t('settings.voice.realtime.model')}
      />
      <OptionPickerBottomSheet<string>
        onClose={close}
        onValueChange={(voiceId) => change({ voice: voiceId })}
        open={picker === 'voice'}
        options={voiceOptions}
        selectedValue={settings.voice}
        size="medium"
        title={t('settings.voice.voice')}
      />
      <OptionPickerBottomSheet<string>
        onClose={close}
        onValueChange={(language) => change({ language })}
        open={picker === 'language'}
        options={languageOptions}
        selectedValue={settings.language}
        size="medium"
        title={t('settings.voice.realtime.language')}
      />
      <OptionPickerBottomSheet<RealtimeVadEagerness>
        onClose={close}
        onValueChange={(vad) => change({ vad })}
        open={picker === 'vad'}
        options={vadOptions}
        selectedValue={settings.vad}
        size="compact"
        title={t('settings.voice.realtime.vadSensitivity')}
      />
      <OptionPickerBottomSheet<RealtimeNoiseReduction>
        onClose={close}
        onValueChange={(noiseReduction) => change({ noiseReduction })}
        open={picker === 'noise'}
        options={noiseOptions}
        selectedValue={settings.noiseReduction}
        size="compact"
        title={t('settings.voice.realtime.noiseReduction')}
      />
      <OptionPickerBottomSheet<RealtimeAudioRoute>
        onClose={close}
        onValueChange={(route) => change({ route })}
        open={picker === 'route'}
        options={routeOptions}
        selectedValue={settings.route}
        size="compact"
        title={t('settings.voice.realtime.audioRoute')}
      />
    </>
  );
}
