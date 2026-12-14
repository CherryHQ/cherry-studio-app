import { Typography, FirstUse } from '@cherrystudio/ui/components';
import { ContentStack } from '@cherrystudio/ui/layout';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useDesktopProviderSync } from '@/frontend/hooks/useDesktopProviderSync';
import type { DesktopImportUnavailableReason } from '@/shared/data/api/schemas/desktopConnections';

import { OnboardingPage } from '../components/OnboardingPage';

const UNAVAILABLE_KEYS = {
  'missing-api-key': 'settings.provider.desktopSync.unavailable.missing-api-key',
  unreadable: 'settings.provider.desktopSync.unavailable.unreadable',
  'unsupported-auth': 'settings.provider.desktopSync.unavailable.unsupported-auth',
  'unsupported-endpoint': 'settings.provider.desktopSync.unavailable.unsupported-endpoint',
} as const satisfies Record<DesktopImportUnavailableReason, string>;

export function OnboardingDesktopSyncScreen({
  connectionId,
  errorMessage,
}: {
  connectionId?: string;
  errorMessage: (error: unknown) => string;
}) {
  const { t } = useTranslation();
  const router = useRouter();
  const sync = useDesktopProviderSync(connectionId);
  const {
    availableConnections: available,
    loadedPreview,
    selectedProviderIds: selected,
    toggleProvider: toggle,
    loadPreview,
    retryPreview,
    previewError,
  } = sync;
  const [importError, setImportError] = useState<unknown>();
  const error = importError ?? previewError;
  const loaded = loadedPreview && {
    id: loadedPreview.connection.id,
    name: loadedPreview.connection.name,
    preview: loadedPreview.preview,
  };
  const retry = () => {
    setImportError(undefined);
    retryPreview();
  };
  const apply = async () => {
    setImportError(undefined);
    try {
      const result = await sync.apply();
      if (result && loadedPreview)
        router.replace({
          pathname: '/onboarding/model',
          params: { connectionId: loadedPreview.connection.id },
        });
    } catch (failure) {
      setImportError(failure);
    }
  };
  const busy = sync.isPreviewing || sync.isImporting;
  return (
    <OnboardingPage
      description={
        loaded
          ? t('settings.provider.desktopSync.source', { name: loaded.name })
          : t('onboarding.device.description')
      }
      footer={
        loaded ? (
          <>
            <Typography.Caption align="center">
              {t('settings.provider.desktopSync.credentialsNotice')}
            </Typography.Caption>
            <FirstUse.Button
              disabled={selected.size === 0 || sync.isPreviewing}
              loading={sync.isImporting}
              onPress={() => void apply()}
            >
              {t('settings.provider.desktopSync.apply', { count: selected.size })}
            </FirstUse.Button>
            <FirstUse.Button disabled={busy} onPress={retry} variant="text">
              {t('settings.provider.desktopSync.retry')}
            </FirstUse.Button>
          </>
        ) : undefined
      }
      onBack={busy ? undefined : () => router.replace('/onboarding')}
      step={{ current: 2, total: 3, label: t('onboarding.step', { current: 2 }) }}
      testID="onboarding-desktop-sync"
      title={t('settings.provider.desktopSync.title')}
    >
      {sync.isLoading || sync.isPreviewing ? (
        <FirstUse.Message loading>{t('settings.provider.desktopSync.fetching')}</FirstUse.Message>
      ) : null}
      {sync.error || error ? (
        <ContentStack gap="item">
          <FirstUse.Message>{errorMessage(error ?? sync.error)}</FirstUse.Message>
          <FirstUse.Button onPress={retry}>{t('common.retry')}</FirstUse.Button>
        </ContentStack>
      ) : null}
      {loaded ? (
        <ContentStack gap="item">
          {loaded.preview.providers.length === 0 ? (
            <FirstUse.Message>
              {t('settings.provider.desktopSync.emptyDescription')}
            </FirstUse.Message>
          ) : (
            loaded.preview.providers.map((provider) => (
              <FirstUse.Choice
                checked={selected.has(provider.id)}
                description={
                  provider.unavailableReason
                    ? t(UNAVAILABLE_KEYS[provider.unavailableReason])
                    : (provider.accountNotice
                        ? `${t('settings.provider.desktopSync.accountNotice')}\n`
                        : '') +
                      t('settings.provider.desktopSync.providerDescription', {
                        count: provider.models.length,
                      })
                }
                disabled={busy || Boolean(provider.unavailableReason)}
                key={provider.id}
                onPress={() => toggle(provider.id)}
                title={provider.name}
              />
            ))
          )}
        </ContentStack>
      ) : !sync.isLoading && !sync.error && !sync.isPreviewing ? (
        <ContentStack gap="item">
          {available.length === 0 ? (
            <>
              <FirstUse.Message>
                {t(
                  connectionId
                    ? 'settings.provider.desktopSync.deviceUnavailableDescription'
                    : 'settings.provider.desktopSync.noDeviceDescription',
                )}
              </FirstUse.Message>
              <FirstUse.Button onPress={() => router.replace('/onboarding/device-connections')}>
                {t('settings.provider.desktopSync.openDeviceConnections')}
              </FirstUse.Button>
            </>
          ) : (
            available.map((connection) => (
              <FirstUse.Option
                key={connection.id}
                onPress={() => void loadPreview(connection)}
                title={connection.name}
              />
            ))
          )}
        </ContentStack>
      ) : null}
    </OnboardingPage>
  );
}
