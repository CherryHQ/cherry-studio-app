import { useToast } from '@cherrystudio/ui/components';
import { useRouter } from 'expo-router';
import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { AppState, Platform } from 'react-native';

import { accountSignInHref, useAccount } from '@/frontend/appShell/account';
import { useAsyncAction } from '@/frontend/hooks/useAsyncAction';
import { useCloud } from '@/frontend/hooks/useCloud';
import { openExternalUrl } from '@/frontend/utils/openExternalUrl';

import { type CloudBillingChannel, resolveCloudBillingCapability } from './billingChannel';
import {
  type CloudBillingActionResult,
  createCloudBillingCheckoutAdapter,
} from './billingCheckoutAdapter';
import { type CloudPlanSummary, selectCloudSubscriptionSummary } from './cloudSubscriptionSummary';
import { SubscriptionSheet, type SubscriptionSheetActionProps } from './SubscriptionSheet';
import { closeSubscriptionSheet, useSubscriptionSheetState } from './subscriptionSheetStore';

const CHANNEL_LABEL_KEYS = {
  app_store: 'cloud.billing.channelAppStore',
  google_play: 'cloud.billing.channelGooglePlay',
  web_alipay: 'cloud.billing.channelAlipay',
  web_stripe: 'cloud.billing.channelWeb',
} as const satisfies Record<CloudBillingChannel, string>;

type BillingAction = 'submitting' | 'restoring';

export function CloudSubscriptionSheetHost() {
  const sheet = useSubscriptionSheetState();
  const { cloud, state: cloudState } = useCloud();
  const { state: account } = useAccount();
  const router = useRouter();
  const { toast } = useToast();
  const { t } = useTranslation();
  const { isEnterprise, isSignedIn } = account;
  const { kind, run } = useAsyncAction<BillingAction>({ mode: 'drop' });
  const busyAction = kind ?? 'idle';
  const pendingReturnRef = useRef(false);

  useEffect(() => {
    if (isEnterprise) {
      pendingReturnRef.current = false;
      return;
    }
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active' && pendingReturnRef.current) {
        pendingReturnRef.current = false;
        void cloud.refresh('manual').catch(() => {});
      }
    });
    return () => subscription.remove();
  }, [cloud, isEnterprise]);

  useEffect(() => {
    if (!sheet.open) return;
    if (isEnterprise) {
      closeSubscriptionSheet();
    } else if (isSignedIn) {
      void cloud.refresh('if-stale').catch(() => {});
    }
  }, [cloud, isEnterprise, isSignedIn, sheet.open]);

  if (isEnterprise) return null;

  const summary = selectCloudSubscriptionSummary(cloudState, {
    isEnterprise,
    requestedModelId: sheet.request?.modelId,
  });
  function createCheckoutAdapter() {
    return createCloudBillingCheckoutAdapter({
      cloud,
      openUrl: openExternalUrl,
      markReturnPending: () => {
        pendingReturnRef.current = true;
      },
    });
  }

  async function runBillingAction(
    action: BillingAction,
    operation: () => Promise<CloudBillingActionResult>,
  ) {
    const outcome = await run(operation, { kind: action });
    if (outcome.status !== 'completed') return;
    switch (outcome.value.status) {
      case 'not_configured':
        toast.show({ label: t('cloud.billing.checkoutPendingServer') });
        break;
      case 'synced_active':
        toast.show({ label: t('cloud.billing.restoredActive'), variant: 'success' });
        break;
      case 'no_active_entitlement':
        toast.show({ label: t('cloud.billing.noActivePurchase') });
        break;
      case 'failed':
        toast.show({ label: t('cloud.billing.restoreFailed'), variant: 'danger' });
        break;
    }
  }

  function resolveActions(plan: CloudPlanSummary | undefined): SubscriptionSheetActionProps {
    const capability = resolveCloudBillingCapability({
      platform: Platform.OS,
      currency: plan?.subscription_price?.currency ?? summary.primaryQuotaWindow?.currency,
    });
    let primaryCtaLabel: string | undefined;
    if (summary.isSubscribed) {
      primaryCtaLabel = t('cloud.sheet.manageSubscription');
    } else if (capability.channel === 'web_alipay') {
      primaryCtaLabel = t('cloud.billing.subscribeAlipay');
    } else if (capability.channel === 'web_stripe') {
      primaryCtaLabel = t('cloud.billing.subscribeWeb');
    }

    function onPrimaryAction(selectedPlan: CloudPlanSummary | undefined) {
      const currency = selectedPlan?.subscription_price?.currency;
      const actionCapability = currency
        ? resolveCloudBillingCapability({ platform: Platform.OS, currency })
        : capability;
      if (summary.isSubscribed) {
        void runBillingAction('submitting', async () => {
          const result = await createCheckoutAdapter().openManageSubscription({
            capability: actionCapability,
          });
          if (result.status === 'failed') pendingReturnRef.current = false;
          return result;
        });
      } else if (selectedPlan) {
        void runBillingAction('submitting', () =>
          createCheckoutAdapter().startPurchase({
            planId: selectedPlan.id,
            capability: actionCapability,
          }),
        );
      }
    }

    return {
      channelSummaryLabel: t(CHANNEL_LABEL_KEYS[capability.channel]),
      isPrimaryBusy: busyAction === 'submitting',
      isRestoreBusy: busyAction === 'restoring',
      legalFootnote: summary.isSubscribed
        ? t(
            capability.surface === 'web'
              ? 'cloud.billing.manageWebNote'
              : 'cloud.billing.managePlatformNote',
          )
        : undefined,
      onPrimaryAction: summary.isSubscribed || plan ? onPrimaryAction : undefined,
      onRestore: () => {
        void runBillingAction('restoring', () => createCheckoutAdapter().restorePurchases());
      },
      primaryCtaLabel,
      showExternalIcon: capability.surface === 'web',
      showRestore: capability.supportsRestore,
    };
  }

  return (
    <SubscriptionSheet
      account={account}
      actionProps={resolveActions}
      onClose={closeSubscriptionSheet}
      onSignIn={() => {
        closeSubscriptionSheet();
        router.push(accountSignInHref('/settings'));
      }}
      open={sheet.open}
      request={sheet.request}
      summary={summary}
    />
  );
}
