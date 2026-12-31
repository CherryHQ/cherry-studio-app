import { BottomSheet, Section, useToast, Picker } from '@cherrystudio/ui/components';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';

import { queryKeys, useBackendModule, usePreference } from '@/frontend/data';
import { refreshVoiceQueries } from '@/frontend/data/voice/refreshVoiceQueries';
import { useI18n } from '@/frontend/i18n';
import { voiceErrorCodeLabelKey } from '@/frontend/utils/voiceErrorLabel';
import {
  isSpeechVoiceId,
  isVoiceModelFailure,
  speechVoicePreference,
  VOICE_ENGINE_DEFINITIONS,
  type SpeechEngineId,
} from '@/shared/contracts/voice';

import { useSpeechVoicePreview } from '../../hooks/useSpeechVoicePreview';
import { speechVoiceOptions } from '../speechVoiceOptions';

/** Keeps voice selection and previews independent across speech engines. */
export function SpeechVoiceSetting({ engine }: { engine: SpeechEngineId }) {
  const { t, locale } = useI18n();
  const { toast } = useToast();
  const voice = useBackendModule('voice');
  const queryClient = useQueryClient();
  const definition = VOICE_ENGINE_DEFINITIONS[engine];
  const [selected, setVoice] = usePreference(speechVoicePreference(engine));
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
    enabled: !!status.data && !unavailable,
  });
  const available = voices.data ?? [];
  const options = speechVoiceOptions(
    definition.setup === 'system'
      ? [{ id: '', name: t('settings.voice.defaultVoice') }, ...available]
      : available,
  );
  const selectedOption = options.find((option) => option.value === selected);
  const change = async (value: string) => {
    if (!isSpeechVoiceId(engine, value)) {
      toast.show({ label: t('voice.error.invalidVoice'), variant: 'danger' });
      return;
    }
    try {
      await setVoice(value);
      if (definition.setup === 'model') await refreshVoiceQueries(queryClient);
    } catch {
      toast.show({ label: t('settings.voice.saveFailed'), variant: 'danger' });
    }
  };
  const describe = () => {
    if (status.data === 'needs-service' && definition.setup === 'provider')
      return t(definition.provider.setupMessage);
    if (unavailable)
      return t(
        definition.setup === 'system'
          ? 'settings.voice.speech.systemUnavailable'
          : 'settings.voice.engine.unavailable',
      );
    if (status.isError || voices.isError) return t('settings.voice.loadVoicesFailed');
    if (selected && voices.data && !selectedOption) return t('voice.error.invalidVoice');
    if (isVoiceModelFailure(status.data)) return t(voiceErrorCodeLabelKey(status.data));
    if (status.data === 'needs-model') return t('settings.voice.model.required');
    return undefined;
  };
  return (
    <>
      <Section.SelectItem
        label={t('settings.voice.voice')}
        description={describe()}
        disabled={status.isPending || voices.isLoading || unavailable}
        onPress={() => {
          if (status.isError) void status.refetch();
          else if (voices.isError) void voices.refetch();
          else setIsPickerOpen(true);
        }}
        testID="settings-voice-speech-voice"
        value={selectedOption?.label ?? selected}
      />
      <BottomSheet
        onClose={closePicker}
        open={isPickerOpen}
        size="medium"
        title={t('settings.voice.voice')}
      >
        <Picker.AudioOptions
          options={options.map(({ value, label, description, language, modelStatus }) => {
            const isPreviewing = activeVoice === value;
            const detail =
              modelStatus === 'needs-model'
                ? t('settings.voice.model.notDownloaded')
                : isVoiceModelFailure(modelStatus)
                  ? t(voiceErrorCodeLabelKey(modelStatus))
                  : description;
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
              previewDisabled: !isPreviewing && (modelStatus ?? status.data) !== 'ready',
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
