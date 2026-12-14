import KeyRoundIcon from '@cherrystudio/app-icons/icons/key-round';
import ServerIcon from '@cherrystudio/app-icons/icons/server';
import { Button, Chip, Typography } from '@cherrystudio/ui/components';
import { Inline } from '@cherrystudio/ui/layout';
import { cn } from '@cherrystudio/ui/utils';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';

import type { useAccountSignInForm } from './useAccountSignInForm';

type Form = ReturnType<typeof useAccountSignInForm>;

/** The reached deployment; an unlocked form can return to address entry from here. */
export function PrivateServerChip({ className, form }: { className?: string; form: Form }) {
  const { t } = useTranslation();
  if (!form.server) return null;
  return (
    <Chip.Tag className={cn('gap-1.5', className)}>
      <ServerIcon className="size-4 text-muted-foreground" />
      <Chip.Label numberOfLines={1}>{form.server.address.replace(/^https:\/\//, '')}</Chip.Label>
      {form.isAddressLocked ? null : (
        <>
          <View className="mx-1 h-3.5 w-px bg-border" />
          <Button
            disabled={form.isBusy}
            onPress={form.changeServer}
            size="inline"
            testID="account-private-change-server"
            variant="ghost"
          >
            {t('account.login.changeServer')}
          </Button>
        </>
      )}
    </Chip.Tag>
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
export function PasswordSignInDivider() {
  const { t } = useTranslation();
  return (
    <Inline gap="item">
      <View className="h-px flex-1 bg-border" />
      <Typography.Description>{t('account.login.ssoDivider')}</Typography.Description>
      <View className="h-px flex-1 bg-border" />
    </Inline>
  );
}
