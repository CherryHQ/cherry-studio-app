import ChevronLeftIcon from '@cherrystudio/app-icons/icons/chevron-left';
import XIcon from '@cherrystudio/app-icons/icons/x';
import { Button, SignInPage, Typography } from '@cherrystudio/ui/components';
import { ContentStack } from '@cherrystudio/ui/layout';
import { useTranslation } from 'react-i18next';

import { getAppLogo } from '@/frontend/appShell/branding';
import { isAcross, useFoldRegion, useWindowClass } from '@/frontend/appShell/layout';

import { AccountSignInFields } from './AccountSignInFields';
import { organizationLabel } from './organizationLabel';
import { PrivateServerChip, PrivateSsoButton } from './PrivateServerSignIn';
import { useAccount } from './useAccount';
import { useAccountSignInForm } from './useAccountSignInForm';

/**
 * `sign-in` and `switch` open from settings and close back to it;
 * `expired` replaces an organization whose session was refused and offers sign-out instead.
 */
export type LoginPurpose = 'sign-in' | 'switch' | 'expired';

type LoginScreenProps = {
  purpose: LoginPurpose;
  returnTo: string;
  /** Closes from settings or signs out when expired. */
  onLeave: () => void;
  /** Called when sign-in keeps the app in place; another organization reloads it instead. */
  onSignedIn?: () => void;
};

/**
 * Cloud sign-in opens Accounts Portal. A private deployment is reached by its address first, then
 * offers single sign-on when it has one, and its own username and password unless it requires
 * single sign-on.
 */
export function LoginScreen({ onLeave, onSignedIn, purpose, returnTo }: LoginScreenProps) {
  const { t } = useTranslation();
  const windowClass = useWindowClass();
  const fold = useFoldRegion();
  const isFoldSplit = Boolean(fold && !isAcross(fold));
  const isWide = windowClass === 'wide';
  const { state } = useAccount();
  const isExpired = purpose === 'expired';
  const form = useAccountSignInForm({ expired: isExpired, returnTo });
  const { isPrivate, canSignIn, server } = form;
  const offersSso = Boolean(server?.sso);
  const isSsoOnly = server !== null && !server.canUsePassword;
  const canChangeServer = isPrivate && server !== null && !form.isAddressLocked;
  const organization = organizationLabel(state);
  const signIn = () => {
    void form.signIn().then((signedIn) => {
      if (signedIn) onSignedIn?.();
    });
  };

  const title = isExpired
    ? t('account.login.expiredTitle')
    : isPrivate
      ? t(server ? 'account.login.serverTitle' : 'account.login.private')
      : purpose === 'switch'
        ? t('account.switch')
        : t('account.login.title');
  const description = isExpired
    ? offersSso
      ? t('account.login.expiredSsoDescription')
      : form.isUsernameLocked
        ? t('account.login.expiredPrivateDescription')
        : organization?.kind === 'organization'
          ? t('account.login.expiredOrganizationDescription', { organization: organization.label })
          : t('account.login.expiredDescription')
    : isPrivate
      ? server
        ? undefined
        : t('account.login.privateDescription')
      : purpose === 'switch'
        ? t('account.login.switchDescription')
        : t('account.login.description');

  return (
    <SignInPage
      layout={isFoldSplit ? 'split' : isWide ? 'wide' : 'compact'}
      logo={getAppLogo()}
      title={title}
      description={description}
      headerAction={
        purpose === 'sign-in' || purpose === 'switch' ? (
          canChangeServer ? (
            <Button
              accessibilityLabel={t('common.back')}
              disabled={form.isBusy}
              icon={<ChevronLeftIcon />}
              onPress={form.changeServer}
              shape="pill"
              variant="secondary"
            />
          ) : (
            <Button
              accessibilityLabel={t('common.close')}
              disabled={state.isBusy}
              icon={<XIcon />}
              onPress={onLeave}
              shape="pill"
              variant="secondary"
            />
          )
        ) : null
      }
      identity={isPrivate ? <PrivateServerChip centered form={form} /> : null}
    >
      {offersSso ? (
        <>
          <PrivateSsoButton form={form} onSignedIn={onSignedIn} />
          {isSsoOnly ? null : (
            <SignInPage.Divider>{t('account.login.ssoDivider')}</SignInPage.Divider>
          )}
        </>
      ) : null}
      {isPrivate ? <AccountSignInFields form={form} onSubmit={signIn} /> : null}
      {isSsoOnly && !isExpired ? null : (
        <ContentStack gap="compact">
          {isPrivate && !server ? (
            <Button
              disabled={!form.canContinue}
              loading={form.isInspecting}
              onPress={() => void form.inspect()}
              size="lg"
              testID="account-private-continue"
            >
              {t('account.login.continue')}
            </Button>
          ) : isSsoOnly ? null : (
            <Button
              disabled={!canSignIn}
              loading={form.submitting === 'password'}
              onPress={signIn}
              size="lg"
              variant={offersSso ? 'secondary' : 'default'}
            >
              {t(isExpired ? 'account.login.reSignIn' : 'account.login.signIn')}
            </Button>
          )}
          {!isExpired && !server ? (
            <Button disabled={form.isBusy} onPress={form.switchMethod} variant="ghost">
              {t(isPrivate ? 'account.login.cloud' : 'account.login.private')}
            </Button>
          ) : null}
          {isExpired ? (
            <Button disabled={state.isBusy} onPress={onLeave} variant="ghost">
              {t('account.signOut')}
            </Button>
          ) : null}
        </ContentStack>
      )}
      <Typography.Description testID="login-local-storage-notice">
        {t(
          isPrivate || isExpired ? 'backup.warning.localOnly' : 'account.login.localStorageNotice',
        )}
      </Typography.Description>
    </SignInPage>
  );
}
