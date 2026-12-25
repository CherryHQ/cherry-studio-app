import { useToast } from '@cherrystudio/ui/components';
import { useFocusEffect } from 'expo-router';
import { useCallback } from 'react';

import { useBackendModule } from '@/frontend/data';
import { useAsyncAction } from '@/frontend/hooks/useAsyncAction';
import { useI18n } from '@/frontend/i18n';
import { voiceErrorLabelKey } from '@/frontend/utils/voiceErrorLabel';
import type { VoiceSelectionId } from '@/shared/contracts/voice';

export function useSpeechVoicePreview(engine: VoiceSelectionId) {
  const voice = useBackendModule('voice');
  const { t, locale } = useI18n();
  const { toast } = useToast();
  const {
    kind: activeVoice,
    getState,
    run,
    cancel,
    activate,
    deactivate,
  } = useAsyncAction<string>({
    autoActivate: false,
    cancelOnBackground: true,
    mode: 'replace',
    resetKey: locale,
  });

  useFocusEffect(
    useCallback(() => {
      activate();
      return deactivate;
    }, [activate, deactivate]),
  );

  const toggle = async (voiceId: string, voiceLanguage?: string) => {
    const current = getState();
    if (current.status === 'running' && current.kind === voiceId) {
      cancel();
      return;
    }
    const result = await run(
      ({ signal }) => {
        const sample = t('settings.voice.preview.sample', { locale: voiceLanguage ?? locale });
        return voice.speak(sample, {
          inputFormat: 'plainText',
          preview: { engine, voiceId },
          signal,
        });
      },
      { kind: voiceId },
    );
    if (result.status === 'failed') {
      const labelKey = voiceErrorLabelKey(result.error);
      toast.show({
        label: labelKey === 'voice.error.failed' ? t('settings.voice.preview.failed') : t(labelKey),
        variant: 'danger',
      });
    }
  };

  return { activeVoice, stop: cancel, toggle };
}
