import {
  Button,
  ProgressTrack,
  Section,
  useAlert,
  useToast,
  Typography,
} from '@cherrystudio/ui/components';
import { ContentStack, Inline } from '@cherrystudio/ui/layout';
import { useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { useSyncExternalStore } from 'react';

import { queryKeys, useBackendModule } from '@/frontend/data';
import { refreshVoiceQueries } from '@/frontend/data/voice/refreshVoiceQueries';
import { useI18n } from '@/frontend/i18n';
import { OFFLINE_SPEECH_VOICES, VoiceError, type VoiceModelModule } from '@/shared/contracts/voice';

const LANGUAGE_PACKS = [
  { engine: 'chibi', name: 'chibi-tts', purpose: 'settings.voice.model.japanese' },
  { engine: 'kitten', name: 'KittenTTS 2 Pico', purpose: 'settings.voice.model.english' },
] as const;

const STATUS_KEYS = {
  checking: 'settings.voice.model.checking',
  verifying: 'settings.voice.model.verifying',
  removing: 'settings.voice.model.removing',
} as const;
const FAILURE_KEYS = {
  download: 'settings.voice.model.downloadFailed',
  verification: 'settings.voice.model.verificationFailed',
  storage: 'settings.voice.model.storageFailed',
  load: 'settings.voice.model.loadFailed',
} as const;

/** React adapter for a transfer owned by the backend, not the settings route. */
function useVoiceModel(model: VoiceModelModule) {
  return useSyncExternalStore(model.subscribe, model.getState, model.getState);
}

export function OfflineModelSetting() {
  const voice = useBackendModule('voice');
  const { t, locale } = useI18n();
  const sense = useQuery({
    queryKey: queryKeys.voice.engineStatus('dictation', 'sensevoice'),
    queryFn: ({ signal }) => voice.getEngineStatus('dictation', 'sensevoice', { signal }),
    networkMode: 'always',
    staleTime: 0,
  });
  // Inspect all voice packages on entry, even when system speech is selected.
  const mili = useQuery({
    queryKey: queryKeys.voice.voices('mili', locale),
    queryFn: ({ signal }) => voice.listVoices('mili', { signal }),
    networkMode: 'always',
    staleTime: 0,
  });

  const packages = useQueries({
    queries: LANGUAGE_PACKS.map(({ engine }) => ({
      queryKey: queryKeys.voice.engineStatus('speech', engine),
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        voice.getEngineStatus('speech', engine, { signal }),
      networkMode: 'always' as const,
      staleTime: 0,
    })),
  });

  return (
    <Section title={t('settings.voice.model.title')} testID="settings-voice-models">
      <OfflineModelRow
        name="SenseVoiceSmall"
        purpose={t('settings.voice.model.recognition')}
        model={voice.localModel}
        testID="voice-model"
        unavailable={sense.data === 'unsupported'}
        pending={!sense.data}
      />
      {OFFLINE_SPEECH_VOICES.mili.map(({ id, name }) => (
        <OfflineModelRow
          key={id}
          name={`mili-tts · ${name}`}
          purpose={t('settings.voice.model.speech')}
          model={voice.speechModels[id]}
          testID={`voice-model-mili-${id}`}
          unavailable={mili.data?.length === 0}
          pending={!mili.data}
        />
      ))}
      {LANGUAGE_PACKS.map(({ engine, name, purpose }, index) => (
        <OfflineModelRow
          key={engine}
          name={name}
          purpose={t(purpose)}
          model={voice.speechModels[engine]}
          testID={`voice-model-${engine}`}
          unavailable={packages[index]?.data === 'unsupported'}
          pending={!packages[index]?.data}
        />
      ))}
    </Section>
  );
}

function OfflineModelRow({
  name,
  purpose,
  model,
  testID,
  unavailable,
  pending,
}: {
  name: string;
  purpose: string;
  model: VoiceModelModule;
  testID: string;
  unavailable: boolean;
  pending: boolean;
}) {
  const state = useVoiceModel(model);
  const queryClient = useQueryClient();
  const { t, format } = useI18n();
  const { alert } = useAlert();
  const { toast } = useToast();
  const transferring = state.status === 'downloading' || state.status === 'verifying';
  const busy = transferring || state.status === 'checking' || state.status === 'removing';
  const size = (state.totalBytes - state.receivedBytes) / 1_000_000;
  const percent =
    state.totalBytes > 0
      ? Math.min(100, Math.floor((100 * state.receivedBytes) / state.totalBytes))
      : 0;
  const downloadLabel =
    state.status === 'failed' ? t('common.retry') : t('settings.voice.model.download');
  const description = unavailable
    ? t('settings.voice.engine.unavailable')
    : state.status === 'failed'
      ? t(FAILURE_KEYS[state.failure ?? 'storage'])
      : state.status === 'downloading'
        ? format.percent(percent / 100)
        : state.status === 'ready'
          ? t('settings.voice.model.downloaded')
          : state.status === 'not-downloaded'
            ? t('settings.voice.model.size', {
                size: format.number(size, { maximumFractionDigits: 1 }),
              })
            : t(STATUS_KEYS[state.status]);
  const run = (operation: Promise<void>) => {
    void operation
      .catch((error: unknown) => {
        // Transfer/storage failures remain inline with their retry action.
        if (model.getState().status !== 'failed')
          toast.show({
            label: t(
              error instanceof VoiceError && error.code === 'busy'
                ? 'voice.error.busy'
                : 'settings.voice.model.storageFailed',
            ),
            variant: 'danger',
          });
      })
      .finally(() => {
        void refreshVoiceQueries(queryClient);
      });
  };
  return (
    <Section.Item density="comfortable">
      <ContentStack gap="item">
        <Inline gap="item">
          <ContentStack gap="tight" size="remaining">
            <Typography.Body emphasis="medium">{name}</Typography.Body>
            <Typography.Caption>
              {purpose} · {description}
            </Typography.Caption>
          </ContentStack>
          <ContentStack size="accessory" gap="tight">
            {transferring ? (
              <Button
                onPress={() => run(model.cancel())}
                size="sm"
                accessibilityLabel={`${t('common.cancel')} ${name}`}
                testID={`${testID}-cancel`}
                variant="secondary"
              >
                {t('common.cancel')}
              </Button>
            ) : state.status !== 'ready' ? (
              <Button
                disabled={busy || unavailable || pending}
                onPress={() => run(model.download())}
                size="sm"
                accessibilityLabel={`${downloadLabel} ${name}`}
                testID={`${testID}-download`}
              >
                {downloadLabel}
              </Button>
            ) : null}
            {!busy && state.hasLocalFiles ? (
              <Button
                onPress={() =>
                  alert.confirm({
                    title: t('settings.voice.model.delete', { name }),
                    confirmLabel: t('common.delete'),
                    role: 'destructive',
                    onConfirm: () => run(model.remove()),
                  })
                }
                size="sm"
                accessibilityLabel={`${t('common.delete')} ${name}`}
                testID={`${testID}-delete`}
                variant="secondary"
              >
                {t('common.delete')}
              </Button>
            ) : null}
          </ContentStack>
        </Inline>
        {state.status === 'downloading' ? (
          <ProgressTrack
            accessibilityLabel={t('settings.voice.model.downloading')}
            variant="download"
            percent={percent}
          />
        ) : null}
      </ContentStack>
    </Section.Item>
  );
}
