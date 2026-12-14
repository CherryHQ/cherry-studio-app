import RefreshCwIcon from '@cherrystudio/app-icons/icons/refresh-cw';
import { Button, RecoveryNotice, Picker } from '@cherrystudio/ui/components';
import { useTranslation } from 'react-i18next';

import type { CloudState } from '@/shared/contracts/cloud';

export function ModelPickerCherryAiEntry({
  state,
  restoring,
  onRetry,
}: {
  state: CloudState;
  restoring: boolean;
  onRetry: () => void;
}) {
  const { t } = useTranslation();

  if (state.guestCatalog === 'error' || state.phase === 'error') {
    const isReauth = state.accountIssue === 'reauth_required';
    const messageKey =
      state.accountIssue === 'account_disabled'
        ? 'cloud.accountDisabled'
        : isReauth
          ? 'cloud.sessionExpired'
          : 'chat.errorPart.reason.providerUnavailable';
    const actionKey = isReauth ? 'account.login.reSignIn' : 'common.retry';

    return (
      <RecoveryNotice
        variant="card"
        tone={isReauth ? 'warning' : 'error'}
        testID="model-picker-cherryai-error"
        message={t(messageKey)}
        actions={
          <Button
            touchTarget="control"
            icon={isReauth ? undefined : <RefreshCwIcon />}
            loading={!isReauth && state.isRefreshing}
            onPress={onRetry}
            shape="pill"
            size="sm"
            testID="model-picker-cherryai-retry"
            variant="tonal"
          >
            {t(actionKey)}
          </Button>
        }
      />
    );
  }

  const loading =
    restoring ||
    state.phase === 'loading' ||
    (state.phase === 'signed_out' && state.guestCatalog !== 'ready');

  return (
    <Picker.Status
      loading={loading}
      label={loading ? t('settings.provider.models.loading') : t('modelPicker.empty')}
      testID={loading ? 'model-picker-cherryai-loading' : 'model-picker-cherryai-empty'}
    />
  );
}
