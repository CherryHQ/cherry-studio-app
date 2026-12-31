import { Button, Composer } from '@cherrystudio/ui/components';
import { useQuery } from '@tanstack/react-query';
import { useRouter } from 'expo-router';

import { destinations } from '@/frontend/appShell/navigation/destinations';
import { useComposerAttachments } from '@/frontend/components/Composer';
import { queryKeys, useBackendModule, usePreference } from '@/frontend/data';
import { useI18n } from '@/frontend/i18n';
import { voiceErrorCodeLabelKey } from '@/frontend/utils/voiceErrorLabel';
import { isVoiceModelFailure, voiceProvider } from '@/shared/contracts/voice';
import { isAudioMediaType } from '@/shared/utils/audioFileTypes';

/** Local chat owns transcription guidance; remote attachments keep their server's capabilities. */
export function AudioAttachmentNotice() {
  const attachments = useComposerAttachments();
  return attachments.some((attachment) => isAudioMediaType(attachment.mediaType)) ? (
    <TranscriptionAvailability />
  ) : null;
}

function TranscriptionAvailability() {
  const { t } = useI18n();
  const router = useRouter();
  const voice = useBackendModule('voice');
  const [engine] = usePreference('feature.voice.transcription_engine');
  const [language] = usePreference('feature.voice.transcription_language');
  const [appLanguage] = usePreference('app.language');
  const status = useQuery({
    // Voice settings invalidate this family after model downloads/removals.
    queryKey: queryKeys.voice.transcriptionStatus(engine, language, appLanguage),
    queryFn: ({ signal }) => voice.getTranscriptionStatus({ signal }),
    networkMode: 'always',
    staleTime: 0,
    retry: false,
  });
  const provider = status.data === 'needs-service' ? voiceProvider(engine) : undefined;
  const needsSettings = !status.isPending && status.data !== 'ready';
  const describe = () => {
    if (status.isPending) return t('settings.voice.model.checking');
    if (status.data === 'ready') return t('attachments.audio.ready');
    if (provider) return t(provider.setupMessage);
    if (isVoiceModelFailure(status.data)) return t(voiceErrorCodeLabelKey(status.data));
    if (status.data === 'needs-model') return t('attachments.audio.needsModel');
    if (status.data === 'needs-setup') return t('voice.error.offlineRecognitionUnavailable');
    return t('voice.error.unsupported');
  };
  return (
    <Composer.Note
      label={describe()}
      action={
        needsSettings ? (
          <Button
            size="sm"
            variant="secondary"
            onPress={() =>
              router.push(
                provider
                  ? destinations.provider.detail({
                      providerId: provider.id,
                      providerName: provider.name,
                    })
                  : '/settings/voice',
              )
            }
          >
            {t(provider ? 'settings.items.modelService' : 'settings.voice.title')}
          </Button>
        ) : undefined
      }
    />
  );
}
