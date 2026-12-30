import { Button, ContentState } from '@cherrystudio/ui/components';
import { StateRegion } from '@cherrystudio/ui/layout';

import { aiFailureReasonTitleKey } from '@/frontend/components/AiFailure/aiFailureDetail';
import type { ProviderModelPullLoadResult } from '@/frontend/data/providers/useProviderModelPull';
import { useI18n, type TextKey } from '@/frontend/i18n';
import type { ModelPullFailure } from '@/shared/contracts/models';
import { isOpenAiOidcProvider } from '@/shared/data/providerOAuth';
import type { Provider } from '@/shared/data/types/provider';

type SyncError = Exclude<ProviderModelPullLoadResult, 'empty' | 'ready'>;

type SyncReason = Exclude<SyncError, ModelPullFailure> | ModelPullFailure['reasonCode'];

const configurationErrors = {
  auth: 'settings.provider.models.syncRecovery.authentication',
  permission: 'onboarding.model.error.permission',
  'disabled-api-keys': 'settings.provider.models.syncRecovery.disabled-api-keys',
  'invalid-endpoint': 'settings.provider.models.syncRecovery.invalid-endpoint',
  'invalid-service-account': 'settings.provider.setup.issues.invalid-service-account',
  'missing-api-key': 'settings.provider.models.syncRecovery.missing-api-key',
  'missing-oauth': 'settings.provider.setup.issues.missing-oauth',
} as const satisfies Partial<Record<SyncReason, string>>;

const retryErrors: Partial<Record<SyncReason, TextKey>> = {
  cancelled: 'settings.provider.models.syncRecovery.failed',
  failed: 'settings.provider.models.syncRecovery.failed',
  network: 'settings.provider.models.syncRecovery.network',
  rate_limit: 'settings.provider.models.syncRecovery.rate-limited',
  timeout: 'settings.provider.models.syncRecovery.timedOut',
  model_not_found: 'settings.provider.models.syncRecovery.unavailable',
  'unsupported-auth': 'settings.provider.models.syncRecovery.unsupported-auth',
  unknown: 'settings.provider.models.syncRecovery.failed',
};

/** Names the credential this provider actually has, so nobody looks for a missing API key. */
export function modelSyncAuthErrorKey(provider: Provider | undefined): TextKey {
  return provider && isOpenAiOidcProvider(provider)
    ? 'settings.provider.account.errors.authorization'
    : configurationErrors.auth;
}

function needsConfiguration(error: SyncReason): error is keyof typeof configurationErrors {
  return Object.hasOwn(configurationErrors, error);
}

export function ProviderModelSyncError({
  error,
  onAddModelManually,
  onConfigure,
  onRetry,
  provider,
  showDescription = false,
}: {
  error: SyncError;
  onAddModelManually: () => void;
  onConfigure: () => void;
  onRetry: () => void;
  provider: Provider | undefined;
  showDescription?: boolean;
}) {
  const { t } = useI18n();
  const configureAction = {
    children: t('settings.provider.models.syncRecovery.configure'),
    onPress: onConfigure,
  };
  const retryAction = { children: t('common.retry'), onPress: onRetry };
  const reason = typeof error === 'string' ? error : error.reasonCode;
  const configureFirst = needsConfiguration(reason);
  const titleKey = configureFirst
    ? reason === 'auth'
      ? modelSyncAuthErrorKey(provider)
      : configurationErrors[reason]
    : typeof error === 'object' &&
        error.catalogIssue === 'endpoint' &&
        reason === 'provider_unavailable'
      ? 'settings.provider.models.syncRecovery.unavailable'
      : (retryErrors[reason] ??
        aiFailureReasonTitleKey(reason) ??
        'settings.provider.models.syncRecovery.failed');

  return (
    <StateRegion spacing="sheet" gap="group">
      <ContentState.Error
        description={
          showDescription ? t('settings.provider.models.syncRecovery.description') : undefined
        }
        primaryAction={configureFirst ? configureAction : retryAction}
        secondaryAction={configureFirst ? retryAction : configureAction}
        title={t(titleKey)}
      />
      <Button onPress={onAddModelManually} variant="ghost">
        {t('settings.provider.models.addTitle')}
      </Button>
    </StateRegion>
  );
}
