import {
  BottomSheet,
  Button,
  ContentState,
  useToast,
  Typography,
  SheetContent,
} from '@cherrystudio/ui/components';
import { ContentStack } from '@cherrystudio/ui/layout';
import { useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { destinations } from '@/frontend/appShell/navigation/destinations';
import { useOpenFileEntry } from '@/frontend/components/FileEntryPreview';
import { useBackendModule, usePreference } from '@/frontend/data';
import { voiceErrorLabelKey } from '@/frontend/utils/voiceErrorLabel';
import { VoiceError } from '@/shared/contracts/voice';

import type { AudioTranscriptionState } from '../hooks/useAudioTranscription';

export function AudioTranscriptionSheet({
  state,
  onClose,
  onRetry,
}: {
  state: AudioTranscriptionState;
  onClose(): void;
  onRetry(): void;
}) {
  const { t, i18n } = useTranslation();
  const router = useRouter();
  const files = useBackendModule('file');
  const { openFileEntry } = useOpenFileEntry();
  const { toast } = useToast();
  const [engine] = usePreference('feature.voice.transcription_engine');
  const needsService =
    state.status === 'failed' &&
    state.error instanceof VoiceError &&
    state.error.code === 'service-not-configured';
  const needsSettings =
    state.status === 'failed' &&
    state.error instanceof VoiceError &&
    [
      'model-not-downloaded',
      'offline-recognition-unavailable',
      'unsupported',
      'service-not-configured',
    ].includes(state.error.code);
  const progress = state.status === 'running' ? state.progress : undefined;
  const fraction = progress ? Math.min(1, progress.completedSeconds / progress.totalSeconds) : 0;
  const openResult = async () => {
    if (state.status !== 'complete') return;
    try {
      const uri = await files.getUri(state.result.entry.id);
      if (!uri) throw new Error('Transcript unavailable');
      onClose();
      openFileEntry({ entry: state.result.entry, uri }, undefined, { allowOutsideList: true });
    } catch {
      toast.show({ label: t('filePreview.openFailed'), variant: 'danger' });
    }
  };
  return (
    <BottomSheet
      open
      onClose={onClose}
      size="compact"
      title={t('library.transcription.title')}
      footer={
        state.status === 'running' ? (
          <Button onPress={onClose} variant="secondary">
            {t('common.cancel')}
          </Button>
        ) : state.status === 'complete' ? (
          <Button onPress={() => void openResult()}>{t('library.transcription.open')}</Button>
        ) : (
          <Button
            onPress={
              needsSettings
                ? () => {
                    onClose();
                    router.push(
                      needsService
                        ? destinations.provider.detail({
                            providerId: 'deepseek',
                            providerName: 'DeepSeek',
                          })
                        : '/settings/voice',
                    );
                  }
                : onRetry
            }
          >
            {needsSettings
              ? t(needsService ? 'settings.items.modelService' : 'settings.voice.title')
              : t('common.retry')}
          </Button>
        )
      }
    >
      <SheetContent layout="progress">
        <Typography.Body emphasis="medium">{state.file.name}</Typography.Body>
        {state.status === 'running' ? (
          <>
            <ContentState.Loading title={t('library.transcription.running')} />
            {progress ? (
              <ContentStack
                accessibilityRole="progressbar"
                accessibilityLabel={t('library.transcription.running')}
                accessibilityValue={{ min: 0, max: 100, now: Math.floor(fraction * 100) }}
              >
                <Typography.Description>
                  {fraction.toLocaleString(i18n.resolvedLanguage, {
                    style: 'percent',
                    maximumFractionDigits: 0,
                  })}
                </Typography.Description>
              </ContentStack>
            ) : null}
            <Typography.Description>
              {t(
                engine === 'deepseek'
                  ? 'deepseek.transcriptionDescription'
                  : 'library.transcription.offline',
              )}
            </Typography.Description>
          </>
        ) : state.status === 'complete' ? (
          <Typography.Body>
            {t('library.transcription.saved', { name: state.result.entry.filename })}
          </Typography.Body>
        ) : (
          <ContentState.Error title={t(voiceErrorLabelKey(state.error))} />
        )}
      </SheetContent>
    </BottomSheet>
  );
}
