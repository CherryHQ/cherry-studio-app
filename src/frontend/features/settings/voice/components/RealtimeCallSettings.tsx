import { OptionPickerBottomSheet, Section, useToast } from '@cherrystudio/ui/components';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useBackendModule, useMultiplePreferences } from '@/frontend/data';
import type { RealtimeAudioRoute } from '@/shared/contracts/voice';
import { parseUniqueModelId, type UniqueModelId } from '@/shared/data/types/model';

import type { useCloudVoiceModels } from '../hooks/useCloudVoiceModels';
import { speechVoiceOptions } from './speechVoiceOptions';

const PREFERENCES = {
  model: 'feature.voice.realtime_model_id',
  voice: 'feature.voice.realtime_voice_id',
  route: 'feature.voice.realtime_audio_route',
  delegate: 'feature.voice.realtime_delegate_work',
} as const;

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
  const [picker, setPicker] = useState<'model' | 'voice' | 'route' | null>(null);
  const modelId = settings.model;
  const model = catalog.realtime.find((option) => option.value === modelId);
  const voices = useQuery({
    queryKey: ['voice', 'realtime-voices', modelId],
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
          const model = value || null;
          if (model !== modelId) change({ model, voice: '' });
        }}
        open={picker === 'model'}
        options={modelOptions}
        selectedValue={modelId ?? ''}
        size="medium"
        title={t('settings.voice.realtime.model')}
      />
      <OptionPickerBottomSheet<string>
        onClose={close}
        onValueChange={(voice) => change({ voice })}
        open={picker === 'voice'}
        options={voiceOptions}
        selectedValue={settings.voice}
        size="medium"
        title={t('settings.voice.voice')}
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
