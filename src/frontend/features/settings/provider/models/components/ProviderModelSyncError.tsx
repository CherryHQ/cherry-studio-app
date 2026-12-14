import { Button, ContentState } from '@cherrystudio/ui/components';
import { StateRegion } from '@cherrystudio/ui/layout';
import { useTranslation } from 'react-i18next';

import type { ProviderModelPullLoadResult } from '@/frontend/data/providers/useProviderModelPull';

type SyncError = Exclude<ProviderModelPullLoadResult, 'empty' | 'ready'>;

const configurationErrors = {
  authentication: 'settings.provider.models.syncRecovery.authentication',
  'disabled-api-keys': 'settings.provider.models.syncRecovery.disabled-api-keys',
  'invalid-endpoint': 'settings.provider.models.syncRecovery.invalid-endpoint',
  'invalid-service-account': 'settings.provider.setup.issues.invalid-service-account',
  'missing-api-key': 'settings.provider.models.syncRecovery.missing-api-key',
  'missing-oauth': 'settings.provider.setup.issues.missing-oauth',
} as const satisfies Partial<Record<SyncError, string>>;

const retryErrors = {
  cancelled: 'settings.provider.models.syncRecovery.failed',
  failed: 'settings.provider.models.syncRecovery.failed',
  network: 'settings.provider.models.syncRecovery.network',
  'rate-limited': 'settings.provider.models.syncRecovery.rate-limited',
  timedOut: 'settings.provider.models.syncRecovery.timedOut',
  unavailable: 'settings.provider.models.syncRecovery.unavailable',
  'unsupported-auth': 'settings.provider.models.syncRecovery.unsupported-auth',
} as const satisfies Record<Exclude<SyncError, keyof typeof configurationErrors>, string>;

function needsConfiguration(error: SyncError): error is keyof typeof configurationErrors {
  return Object.hasOwn(configurationErrors, error);
}

export function ProviderModelSyncError({
  error,
  onAddModelManually,
  onConfigure,
  onRetry,
  showDescription = false,
}: {
  error: SyncError;
  onAddModelManually: () => void;
  onConfigure: () => void;
  onRetry: () => void;
  showDescription?: boolean;
}) {
  const { t } = useTranslation();
  const configureAction = {
    children: t('settings.provider.models.syncRecovery.configure'),
    onPress: onConfigure,
  };
  const retryAction = { children: t('common.retry'), onPress: onRetry };
  const configureFirst = needsConfiguration(error);

  return (
    <StateRegion spacing="sheet" gap="group">
      <ContentState.Error
        description={
          showDescription ? t('settings.provider.models.syncRecovery.description') : undefined
        }
        primaryAction={configureFirst ? configureAction : retryAction}
        secondaryAction={configureFirst ? retryAction : configureAction}
        title={t(configureFirst ? configurationErrors[error] : retryErrors[error])}
      />
      <Button onPress={onAddModelManually} variant="ghost">
        {t('settings.provider.models.addTitle')}
      </Button>
    </StateRegion>
  );
}
