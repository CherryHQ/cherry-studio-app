import PlayIcon from '@cherrystudio/app-icons/icons/play';
import SquareIcon from '@cherrystudio/app-icons/icons/square';
import { BottomSheet, Button, Section } from '@cherrystudio/ui/components';
import { cn } from '@cherrystudio/ui/utils';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ScrollView, View } from 'react-native';

import { useBackendModule, usePreference } from '@/frontend/data';
import { useThemeColor } from '@/frontend/hooks/useThemeColor';

import { useSpeechVoicePreview } from '../hooks/useSpeechVoicePreview';
import { useVoiceSettingSave } from '../hooks/useVoiceSettingSave';
import { speechVoiceOptions } from './speechVoiceOptions';
import type { SpeechSettingsEngine } from './voiceSettingsCatalog';

export function SpeechVoiceSetting({ engine }: { engine: SpeechSettingsEngine }) {
  const { t, i18n } = useTranslation();
  const backgroundColor = useThemeColor('background');
  const save = useVoiceSettingSave();
  const voice = useBackendModule('voice');
  const [systemVoice, setSystemVoice] = usePreference('feature.voice.system_voice');
  const [deepseekVoice, setDeepseekVoice] = usePreference('feature.voice.deepseek_voice');
  const [cloudVoices, setCloudVoices] = usePreference('feature.voice.cloud_voices');
  const selected =
    engine === 'system'
      ? systemVoice
      : engine === 'deepseek'
        ? deepseekVoice
        : (cloudVoices[engine] ?? '');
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
            label: t(
              engine === 'system'
                ? 'settings.voice.defaultVoice'
                : 'settings.voice.selection.default',
            ),
            description: undefined,
            language: undefined,
          },
        ]),
    ...speechVoiceOptions(voices.data ?? []),
  ];
  const change = (value: string) => {
    if (engine === 'system') {
      save(setSystemVoice(value));
    } else if (engine === 'deepseek') {
      if (value === 'stella' || value === 'tide') save(setDeepseekVoice(value));
    } else {
      const next = { ...cloudVoices };
      if (value) next[engine] = value;
      else delete next[engine];
      save(setCloudVoices(next));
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
            ? t(
                engine === 'deepseek'
                  ? 'deepseek.setupRequired'
                  : 'voice.error.serviceNotConfigured',
              )
            : unavailable
              ? t(
                  engine === 'system'
                    ? 'settings.voice.speech.systemUnavailable'
                    : 'voice.error.unsupported',
                )
              : status.isError || voices.isError
                ? t('settings.voice.loadVoicesFailed')
                : invalid
                  ? t(
                      engine === 'system'
                        ? 'voice.error.invalidVoice'
                        : 'settings.voice.unavailableSelection',
                    )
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
