import { useAlert } from '@cherrystudio/ui/components';
import { useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Platform } from 'react-native';

import { accountSignInHref, rememberCloudModelTap, useAccount } from '@/frontend/appShell/account';
import { useCloud } from '@/frontend/hooks/useCloud';
import { getCloudModelDisplayName } from '@/frontend/utils/modelDisplayName';
import { CLOUD_PROVIDER_NAME, type CloudModelUse } from '@/shared/contracts/cloud';

import { canShowCloudUpgradeEntries } from './billingChannel';
import { getCloudModelOffers, getCloudModelTapNotice } from './cloudModelOffers';
import { openSubscriptionSheet, type SubscriptionSheetSource } from './subscriptionSheetStore';
import { useCloudModelActivation } from './useCloudModelActivation';

export function useCloudModelBrowser(
  enabled: boolean,
  use?: CloudModelUse,
  { autoRefresh = true, source }: { autoRefresh?: boolean; source?: SubscriptionSheetSource } = {},
) {
  const { cloud, state } = useCloud();
  const { account, state: accountState } = useAccount();
  const { t } = useTranslation();
  const { alert } = useAlert();
  const router = useRouter();
  const activate = useCloudModelActivation();
  const canBrowse = enabled && !accountState.isEnterprise && !accountState.isRestoringSession;
  const refresh = useCallback(() => {
    if (canBrowse) void cloud.refreshProvider().catch(() => {});
  }, [canBrowse, cloud]);
  useEffect(() => {
    if (autoRefresh && canBrowse) void cloud.refresh().catch(() => {});
  }, [autoRefresh, canBrowse, cloud]);
  const offers = useMemo(() => getCloudModelOffers(state, use), [state, use]);
  const hasLockedAmdOffer = useMemo(
    () =>
      Array.from(offers.values()).some(
        (offer) =>
          offer.isAmd &&
          offer.model.activation_required &&
          Boolean(offer.model.activation_endpoint) &&
          offer.reason !== 'subscription_required',
      ),
    [offers],
  );
  const isActiveAccount =
    state.phase === 'ready' && !state.accountIssue && state.account?.account.status === 'active';
  useEffect(() => {
    if (autoRefresh && canBrowse && isActiveAccount && hasLockedAmdOffer) {
      void cloud.refreshAmd().catch(() => {});
    }
  }, [autoRefresh, canBrowse, cloud, hasLockedAmdOffer, isActiveAccount]);

  const signInAgain = useCallback(
    (destination: string) => {
      router.push(accountSignInHref(destination, { purpose: 'sign-in', cancelTo: destination }));
    },
    [router],
  );

  const press = useCallback(
    (id: string, returnTo: string, close?: () => void, resume = true) => {
      const current = account.getState();
      if (current.isRestoringSession || current.isEnterprise) return;
      const currentCloud = cloud.getState();
      const offer = getCloudModelOffers(currentCloud, use).get(id);
      if (
        (offer?.reason === 'signed_out' && (!current.isSignedIn || current.needsSignIn)) ||
        offer?.reason === 'reauth_required'
      ) {
        const destination = resume ? rememberCloudModelTap(returnTo, id) : returnTo;
        close?.();
        router.push(
          accountSignInHref(destination, {
            cancelTo: returnTo,
            purpose: offer.reason === 'reauth_required' ? 'sign-in' : undefined,
          }),
        );
        return;
      }
      if (
        offer?.reason === 'subscription_required' &&
        canShowCloudUpgradeEntries({
          platform: Platform.OS,
          distributionChannel: currentCloud.distributionChannel,
          billingState: currentCloud.billing,
        })
      ) {
        close?.();
        openSubscriptionSheet({
          source: source ?? 'model_picker',
          modelId: id,
          modelName: getCloudModelDisplayName(offer.model, t),
        });
        return;
      }
      if (offer?.reason === 'activation_required' || offer?.canViewUsage) {
        void activate(id, close);
        return;
      }
      const notice = offer?.reason === 'signed_out' ? undefined : getCloudModelTapNotice(offer);
      if (notice) {
        alert.show({
          title: offer ? getCloudModelDisplayName(offer.model, t) : CLOUD_PROVIDER_NAME,
          description: t(notice),
        });
      }
    },
    [account, alert, activate, cloud, router, source, t, use],
  );
  return { state, offers, refresh, press, accountState, signInAgain };
}
