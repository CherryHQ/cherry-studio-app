import { useAlert, useToast } from '@cherrystudio/ui/components';
import { useGlobalSearchParams, usePathname, useRouter, useSegments } from 'expo-router';
import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';

import { rememberAccountReturnTo } from './accountNavigation';
import { accountSessionReturnTo, accountSignInHref } from './accountRoute';
import { organizationLabel } from './organizationLabel';
import { useAccount } from './useAccount';
import { useAccountErrorReporter } from './useAccountErrorReporter';

/** Shared sign-in, organization switching, and sign-out actions across account surfaces. */
export function useAccountActions({
  onBeforeNavigate,
  returnTo,
}: {
  onBeforeNavigate?: () => void;
  returnTo?: string;
} = {}) {
  const { t } = useTranslation();
  const router = useRouter();
  const pathname = usePathname();
  const params = useGlobalSearchParams();
  const segments = useSegments();
  const { alert } = useAlert();
  const { toast } = useToast();
  const { account, state } = useAccount();
  const reportAccountError = useAccountErrorReporter('useAccountActions');

  const organization = organizationLabel(state);
  const isSignedIn = state.isSignedIn || state.isEnterprise;
  const canSwitchOrganization = isSignedIn && !state.privateAddress;
  const resolvedReturnTo = returnTo ?? accountSessionReturnTo(pathname, params, segments);

  const openSignIn = useCallback(
    (overrideReturnTo?: string) => {
      if (account.getState().isBusy) return;
      onBeforeNavigate?.();
      router.push(accountSignInHref(overrideReturnTo ?? resolvedReturnTo));
    },
    [account, onBeforeNavigate, resolvedReturnTo, router],
  );

  const switchOrganization = useCallback(
    (overrideReturnTo?: string) => {
      if (account.getState().isBusy) return;
      onBeforeNavigate?.();
      rememberAccountReturnTo(overrideReturnTo ?? resolvedReturnTo);
      void account.switchSpace().catch(reportAccountError);
    },
    [account, onBeforeNavigate, reportAccountError, resolvedReturnTo],
  );

  const signOut = useCallback(() => {
    if (account.getState().isBusy) return Promise.resolve(false);
    return account.signOut().then(
      () => true,
      (error: unknown) => {
        reportAccountError(error);
        return false;
      },
    );
  }, [account, reportAccountError]);

  const requestSignOut = useCallback(() => {
    const latest = account.getState();
    if (latest.isBusy) return;
    const latestOrganization = organizationLabel(latest);
    if (!latest.isEnterprise) {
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
        latestOrganization?.kind === 'organization'
          ? t('account.signOutConfirm.organizationTitle', {
              organization: latestOrganization.label,
            })
          : t('account.signOutConfirm.title'),
    });
  }, [account, alert, signOut, t, toast]);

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
