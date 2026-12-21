import { Button, Picker } from '@cherrystudio/ui/components';
import { useTranslation } from 'react-i18next';

import type { CloudState } from '@/shared/contracts/cloud';

export function ModelPickerCherryAiEntry({
  state,
  restoring,
  onSignInAgain,
  onSubscribe,
}: {
  state: CloudState;
  restoring: boolean;
  onSignInAgain: () => void;
  onSubscribe?: () => void;
}) {
  const { t } = useTranslation();
  const subscribeAction =
    onSubscribe && state.phase === 'signed_out' ? (
      <Button
        onPress={onSubscribe}
        shape="pill"
        size="sm"
        testID="model-picker-cherryai-subscribe"
        touchTarget="control"
        variant="secondary"
      >
        {t('cloud.error.subscribeCherryAi')}
      </Button>
    ) : undefined;

  if (state.guestCatalog === 'error' || state.phase === 'error') {
    const isReauth = state.accountIssue === 'reauth_required';
    const labelKey =
      state.accountIssue === 'account_disabled'
        ? 'cloud.accountDisabled'
        : isReauth
          ? 'cloud.sessionExpired'
          : 'chat.errorPart.reason.providerUnavailable';

    return (
      <Picker.Empty
        accessibilityLabel={t(labelKey)}
        action={
          isReauth ? (
            <Button
              onPress={onSignInAgain}
              shape="pill"
              size="sm"
              testID="model-picker-cherryai-reauth"
              touchTarget="control"
              variant="secondary"
            >
              {t('account.login.reSignIn')}
            </Button>
          ) : (
            subscribeAction
          )
        }
        testID="model-picker-cherryai-error"
      />
    );
  }

  const loading =
    restoring ||
    state.phase === 'loading' ||
    (state.phase === 'signed_out' && state.guestCatalog !== 'ready');

  if (loading) {
    return (
      <Picker.Status
        loading
        label={t('settings.provider.models.loading')}
        testID="model-picker-cherryai-loading"
      />
    );
  }

  return (
    <Picker.Empty
      accessibilityLabel={t('modelPicker.empty')}
      action={subscribeAction}
      testID="model-picker-cherryai-empty"
    />
  );
}
