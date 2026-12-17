import { useToast } from '@cherrystudio/ui/components';
import { useFocusEffect } from 'expo-router';
import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';

import { useBackendModule } from '@/frontend/data';
import { useAsyncAction } from '@/frontend/hooks/useAsyncAction';
import { loadLocaleCatalog } from '@/frontend/i18n/resources';
import { voiceErrorLabelKey } from '@/frontend/utils/voiceErrorLabel';
import type { VoiceSelectionId } from '@/shared/contracts/voice';
import { resolveAppLanguage } from '@/shared/utils/languages';

export function useSpeechVoicePreview(engine: VoiceSelectionId) {
  const voice = useBackendModule('voice');
  const { t, i18n } = useTranslation();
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
    resetKey: i18n.resolvedLanguage,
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
        const locale = resolveAppLanguage(null, [voiceLanguage ?? '', i18n.resolvedLanguage ?? '']);
        const sample = loadLocaleCatalog(locale)['settings.voice.preview.sample']!;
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
