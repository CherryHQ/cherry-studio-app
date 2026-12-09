import { useAlert, useToast } from '@cherrystudio/ui/components';
import { useRouter } from 'expo-router';
import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';

import { rememberAccountReturnTo } from './accountNavigation';
import { accountSignInHref } from './accountRoute';
import { organizationLabel } from './organizationLabel';
import { useAccount } from './useAccount';
import { useAccountErrorReporter } from './useAccountErrorReporter';

/** Shared sign-in, organization switching, and sign-out actions across account surfaces. */
export function useAccountActions({
  onBeforeNavigate,
  returnTo = '/',
}: {
  onBeforeNavigate?: () => void;
  returnTo?: string;
} = {}) {
  const { t } = useTranslation();
  const router = useRouter();
  const { alert } = useAlert();
  const { toast } = useToast();
  const { account, state } = useAccount();
  const reportAccountError = useAccountErrorReporter('useAccountActions');

  const organization = organizationLabel(state);
  const isSignedIn = state.isSignedIn || state.isEnterprise;
  const canSwitchOrganization = isSignedIn && !state.privateAddress;

  const openSignIn = useCallback(
    (overrideReturnTo?: string) => {
      onBeforeNavigate?.();
      router.push(accountSignInHref(overrideReturnTo ?? returnTo));
    },
    [onBeforeNavigate, returnTo, router],
  );

  const switchOrganization = useCallback(
    (overrideReturnTo?: string) => {
      onBeforeNavigate?.();
      rememberAccountReturnTo(overrideReturnTo ?? returnTo);
      void account.switchSpace().catch(reportAccountError);
    },
    [account, onBeforeNavigate, reportAccountError, returnTo],
  );

  const signOut = useCallback(
    () =>
      account.signOut().then(
        () => true,
        (error: unknown) => {
          reportAccountError(error);
          return false;
        },
      ),
    [account, reportAccountError],
  );

  const requestSignOut = useCallback(() => {
    if (!state.isEnterprise) {
      void signOut().then((signedOut) => {
        if (signedOut) toast.show({ label: t('account.signedOutToast'), variant: 'success' });
      });
      return;
    }
    alert.confirm({
      confirmLabel: t('account.signOut'),
      description: t('account.signOutConfirm.description'),
      onConfirm: () => void signOut(),
      role: 'destructive',
      title:
        organization?.kind === 'organization'
          ? t('account.signOutConfirm.organizationTitle', { organization: organization.label })
          : t('account.signOutConfirm.title'),
    });
  }, [alert, organization, signOut, state.isEnterprise, t, toast]);

  return {
    account,
    canSwitchOrganization,
    isSignedIn,
    openSignIn,
    organization,
    requestSignOut,
    state,
    switchOrganization,
  };
}
