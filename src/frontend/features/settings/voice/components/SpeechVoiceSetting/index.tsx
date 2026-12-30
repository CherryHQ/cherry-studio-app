import { BottomSheet, Section, useToast, Picker } from '@cherrystudio/ui/components';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';

import { queryKeys, useBackendModule, usePreference } from '@/frontend/data';
import { refreshVoiceQueries } from '@/frontend/data/voice/refreshVoiceQueries';
import { useI18n } from '@/frontend/i18n';
import {
  isDeepseekSpeechVoiceId,
  isOfflineSpeechEngine,
  isOfflineSpeechVoice,
  type VoiceEngineId,
} from '@/shared/contracts/voice';

import { useSpeechVoicePreview } from '../../hooks/useSpeechVoicePreview';
import { speechVoiceOptions } from '../speechVoiceOptions';

/** Keeps voice selection and previews independent across speech engines. */
export function SpeechVoiceSetting({ engine }: { engine: VoiceEngineId }) {
  const { t, locale } = useI18n();
  const { toast } = useToast();
  const voice = useBackendModule('voice');
  const queryClient = useQueryClient();
  const offline = isOfflineSpeechEngine(engine);
  const [selected, setVoice] = usePreference(
    offline || engine === 'deepseek'
      ? `feature.voice.${engine}_voice`
      : 'feature.voice.system_voice',
  );
  const [isPickerOpen, setIsPickerOpen] = useState(false);
  const { activeVoice, stop, toggle } = useSpeechVoicePreview(engine);
  const closePicker = () => {
    stop();
    setIsPickerOpen(false);
  };
  const status = useQuery({
    networkMode: 'always',
    queryKey: queryKeys.voice.engineStatus('speech', engine),
    queryFn: ({ signal }) => voice.getEngineStatus('speech', engine, { signal }),
  });
  const unavailable = status.data === 'unsupported' || status.data === 'needs-service';
  const voices = useQuery({
    networkMode: 'always',
    queryKey: queryKeys.voice.voices(engine, locale),
    queryFn: ({ signal }) => voice.listVoices(engine, { signal }),
    enabled: status.data === 'ready' || (offline && status.data === 'needs-model'),
  });
  const options: ReturnType<typeof speechVoiceOptions> = [
    ...(engine !== 'system'
      ? []
      : [
          {
            value: '',
            label: t('settings.voice.defaultVoice'),
            description: undefined,
            language: undefined,
          },
        ]),
    ...speechVoiceOptions(voices.data ?? []),
  ];
  const change = async (value: string) => {
    try {
      if (offline && !isOfflineSpeechVoice(engine, value))
        throw new Error('Invalid offline speech voice');
      if (engine === 'deepseek' && !isDeepseekSpeechVoiceId(value))
        throw new Error('Invalid DeepSeek voice');
      await setVoice(value);
      if (engine === 'mili') await refreshVoiceQueries(queryClient);
    } catch {
      toast.show({ label: t('settings.voice.saveFailed'), variant: 'danger' });
    }
  };
  const invalid = Boolean(
    selected && voices.data && !options.some((option) => option.value === selected),
  );
  return (
    <>
      <Section.SelectItem
        label={t('settings.voice.voice')}
        description={
          status.data === 'needs-service'
            ? t('deepseek.setupRequired')
            : unavailable
              ? t(
                  engine === 'system'
                    ? 'settings.voice.speech.systemUnavailable'
                    : 'settings.voice.engine.unavailable',
                )
              : status.isError || voices.isError
                ? t('settings.voice.loadVoicesFailed')
                : invalid
                  ? t('voice.error.invalidVoice')
                  : status.data === 'needs-model'
                    ? t('settings.voice.model.required')
                    : undefined
        }
        disabled={status.isPending || voices.isLoading || unavailable}
        onPress={() => {
          if (status.isError) void status.refetch();
          else if (voices.isError) void voices.refetch();
          else setIsPickerOpen(true);
        }}
        testID="settings-voice-speech-voice"
        value={options.find((option) => option.value === selected)?.label ?? selected}
      />
      <BottomSheet
        onClose={closePicker}
        open={isPickerOpen}
        size="medium"
        title={t('settings.voice.voice')}
      >
        <Picker.AudioOptions
          options={options.map(({ value, label, description, language }) => {
            const isPreviewing = activeVoice === value;
            const missing =
              offline && !voices.data?.find((voice) => voice.id === value)?.downloaded;
            const detail = missing ? t('settings.voice.model.notDownloaded') : description;
            const name = detail ? `${label}, ${detail}` : label;
            return {
              id: value,
              label,
              description: detail,
              accessibilityLabel: name,
              previewLabel: t(
                isPreviewing
                  ? 'settings.voice.preview.stopVoice'
                  : 'settings.voice.preview.playVoice',
                { name },
              ),
              isPreviewing,
              selected: selected === value,
              previewDisabled: !isPreviewing && (offline ? missing : status.data !== 'ready'),
              onPreview: () => void toggle(value, language),
              previewTestID: `settings-voice-preview-${value || 'default'}`,
              onSelect: () => {
                closePicker();
                if (selected !== value) void change(value);
              },
            };
          })}
        />
      </BottomSheet>
    </>
  );
}
