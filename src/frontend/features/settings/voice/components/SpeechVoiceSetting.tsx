import PlayIcon from '@cherrystudio/app-icons/icons/play';
import SquareIcon from '@cherrystudio/app-icons/icons/square';
import { BottomSheet, Button, Section, useToast } from '@cherrystudio/ui/components';
import { cn } from '@cherrystudio/ui/utils';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ScrollView, View } from 'react-native';

import { useBackendModule, usePreference } from '@/frontend/data';
import { useThemeColor } from '@/frontend/hooks/useThemeColor';
import type { VoiceSelectionId } from '@/shared/contracts/voice';
import { isUniqueModelId } from '@/shared/data/types/model';

import { useSpeechVoicePreview } from '../hooks/useSpeechVoicePreview';
import { speechVoiceOptions } from './speechVoiceOptions';

/** Lists voices for the effective speech engine and auditions without saving. */
export function SpeechVoiceSetting({ engine }: { engine: VoiceSelectionId }) {
  const { t, i18n } = useTranslation();
  const backgroundColor = useThemeColor('background');
  const { toast } = useToast();
  const voice = useBackendModule('voice');
  const [systemVoice, setSystemVoice] = usePreference('feature.voice.system_voice');
  const [deepseekVoice, setDeepseekVoice] = usePreference('feature.voice.deepseek_voice');
  const [cloudVoice, setCloudVoice] = usePreference('feature.voice.speech_voice_id');
  const isCloud = isUniqueModelId(engine);
  const selected = isCloud ? cloudVoice : engine === 'deepseek' ? deepseekVoice : systemVoice;
  const [isPickerOpen, setIsPickerOpen] = useState(false);
  const { activeVoice, stop, toggle } = useSpeechVoicePreview(engine);
  const closePicker = () => {
    stop();
    setIsPickerOpen(false);
  };
  const status = useQuery({
    queryKey: ['voice', 'engine-status', 'speech', engine],
    queryFn: ({ signal }) => voice.getEngineStatus('speech', engine, { signal }),
  });
  const unavailable = status.data === 'unsupported' || status.data === 'needs-service';
  const voices = useQuery({
    queryKey: ['voice', 'voices', engine, i18n.resolvedLanguage],
    queryFn: ({ signal }) => voice.listVoices(engine, { signal }),
    enabled: status.data === 'ready',
  });
  const options: ReturnType<typeof speechVoiceOptions> = [
    ...(engine === 'deepseek'
      ? []
      : [
          {
            value: '',
            label: t(isCloud ? 'settings.voice.cloud.defaultVoice' : 'settings.voice.defaultVoice'),
            description: undefined,
            language: undefined,
          },
        ]),
    ...speechVoiceOptions(voices.data ?? []),
  ];
  const change = (value: string) => {
    const save = isCloud
      ? setCloudVoice(value)
      : engine === 'deepseek' && (value === 'stella' || value === 'tide')
        ? setDeepseekVoice(value)
        : setSystemVoice(value);
    void save.catch(() => {
      toast.show({ label: t('settings.voice.saveFailed'), variant: 'danger' });
    });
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
            ? t(isCloud ? 'settings.voice.cloud.unavailable' : 'deepseek.setupRequired')
            : unavailable
              ? t(
                  isCloud
                    ? 'settings.voice.engine.unavailable'
                    : 'settings.voice.speech.systemUnavailable',
                )
              : status.isError || voices.isError
                ? t('settings.voice.loadVoicesFailed')
                : invalid
                  ? t('voice.error.invalidVoice')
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
        <ScrollView contentContainerClassName="px-2 pt-2 pb-4" showsVerticalScrollIndicator={false}>
          <Section contentClassName="gap-1" variant="plain">
            {options.map(({ value, label, description, language }) => {
              const isPreviewing = activeVoice === value;
              const name = description ? `${label}, ${description}` : label;
              return (
                <View
                  className={cn(
                    'flex-row items-center gap-3 rounded-2xl px-3',
                    isPreviewing && 'bg-secondary/60',
                  )}
                  key={value}
                  style={{ borderCurve: 'continuous' }}
                >
                  <Button
                    accessibilityLabel={t(
                      isPreviewing
                        ? 'settings.voice.preview.stopVoice'
                        : 'settings.voice.preview.playVoice',
                      { name },
                    )}
                    accessibilityState={{ selected: isPreviewing }}
                    disabled={!isPreviewing && status.data !== 'ready'}
                    haptic="light"
                    hitSlop={6}
                    icon={
                      <View className="size-4 items-center justify-center">
                        {isPreviewing ? (
                          <SquareIcon
                            className="text-background"
                            fill={backgroundColor}
                            size={11}
                          />
                        ) : (
                          <PlayIcon className="translate-x-[0.5px] text-foreground" size={14} />
                        )}
                      </View>
                    }
                    onPress={() => void toggle(value, language)}
                    shape="pill"
                    size="sm"
                    testID={`settings-voice-preview-${value || 'default'}`}
                    variant={isPreviewing ? 'default' : 'tonal'}
                  />
                  <View className="min-w-0 flex-1">
                    <Section.RadioItem
                      accessibilityLabel={name}
                      description={description}
                      inset="none"
                      label={label}
                      onPress={() => {
                        closePicker();
                        if (selected !== value) change(value);
                      }}
                      selected={selected === value}
                    />
                  </View>
                </View>
              );
            })}
          </Section>
        </ScrollView>
      </BottomSheet>
    </>
  );
}
