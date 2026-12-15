import KeyRoundIcon from '@cherrystudio/app-icons/icons/key-round';
import ServerIcon from '@cherrystudio/app-icons/icons/server';
import { Button, Glyph, SignInPage } from '@cherrystudio/ui/components';
import { useTranslation } from 'react-i18next';

import type { useAccountSignInForm } from './useAccountSignInForm';

type Form = ReturnType<typeof useAccountSignInForm>;

/** The reached deployment; an unlocked form can return to address entry from here. */
export function PrivateServerChip({ centered, form }: { centered?: boolean; form: Form }) {
  const { t } = useTranslation();
  if (!form.server) return null;
  return (
    <SignInPage.Identity
      centered={centered}
      icon={<Glyph icon={ServerIcon} tone="muted" />}
      label={form.server.address.replace(/^https:\/\//, '')}
      action={
        form.isAddressLocked ? null : (
          <Button
            disabled={form.isBusy}
            onPress={form.changeServer}
            size="inline"
            testID="account-private-change-server"
            variant="ghost"
          >
            {t('account.login.changeServer')}
          </Button>
        )
      }
    />
  );
}

export function PrivateSsoButton({ form, onSignedIn }: { form: Form; onSignedIn?: () => void }) {
  const { t } = useTranslation();
  return (
    <Button
      disabled={form.isBusy}
      icon={<KeyRoundIcon />}
      loading={form.submitting === 'sso'}
      onPress={() => {
        void form.signInSso().then((signedIn) => {
          if (signedIn) onSignedIn?.();
        });
      }}
      size="lg"
      testID="account-private-sso"
    >
      {t('account.login.sso')}
    </Button>
  );
}

/** Separates single sign-on from the password fields that follow it. */
