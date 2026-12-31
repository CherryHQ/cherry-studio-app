import {
  Button,
  ProgressTrack,
  Section,
  useAlert,
  useToast,
  Typography,
} from '@cherrystudio/ui/components';
import { ContentStack, Inline } from '@cherrystudio/ui/layout';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useSyncExternalStore } from 'react';

import { queryKeys, useBackendModule } from '@/frontend/data';
import { refreshVoiceQueries } from '@/frontend/data/voice/refreshVoiceQueries';
import { useI18n } from '@/frontend/i18n';
import { voiceErrorCodeLabelKey } from '@/frontend/utils/voiceErrorLabel';
import { VoiceError, type VoiceModelPackage } from '@/shared/contracts/voice';

const STATUS_KEYS = {
  checking: 'settings.voice.model.checking',
  verifying: 'settings.voice.model.verifying',
  removing: 'settings.voice.model.removing',
} as const;

export function OfflineModelSetting() {
  const { modelPackages } = useBackendModule('voice');
  const { t } = useI18n();
  return (
    <Section title={t('settings.voice.model.title')} testID="settings-voice-models">
      {modelPackages.map((item) => (
        <OfflineModelRow key={item.id} item={item} />
      ))}
    </Section>
  );
}

function OfflineModelRow({ item }: { item: VoiceModelPackage }) {
  const { id: testID, name, model } = item;
  const state = useSyncExternalStore(model.subscribe, model.getState, model.getState);
  const status = useQuery({
    queryKey: queryKeys.voice.modelPackage(item.id),
    queryFn: ({ signal }) => item.status(signal),
    networkMode: 'always',
    staleTime: 0,
  });
  const unavailable = status.data === 'unsupported';
  const pending = !status.data;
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
  const purpose = t(item.purpose);
  const description = unavailable
    ? t('settings.voice.engine.unavailable')
    : state.status === 'failed'
      ? t(voiceErrorCodeLabelKey(state.failure))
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
              {item.voiceCount && item.voiceCount > 1
                ? t('settings.voice.model.withVoices', { purpose, count: item.voiceCount })
                : purpose}{' '}
              · {description}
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
