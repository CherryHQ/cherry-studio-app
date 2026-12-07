import { useToast } from '@cherrystudio/ui/components';
import { useRouter } from 'expo-router';
import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AppState, Platform } from 'react-native';

import { accountSignInHref, useAccount } from '@/frontend/appShell/account';
import { useAsyncAction } from '@/frontend/hooks/useAsyncAction';
import { useCloud } from '@/frontend/hooks/useCloud';

import { getNativeStoreBilling, type StoreProductInfo } from '../../../../modules/store-billing';
import {
  cloudBillingMethodLabelKey,
  type CloudBillingUnavailableReason,
  getStoreProductMappings,
  resolveCloudBillingResolution,
} from './billingChannel';
import {
  type CloudBillingActionResult,
  createCloudBillingCheckoutAdapter,
  refreshCloudBillingAccount,
} from './billingCheckoutAdapter';
import { CloudStoreBillingBridge } from './CloudStoreBillingBridge';
import { type CloudPlanSummary, selectCloudSubscriptionSummary } from './cloudSubscriptionSummary';
import { isNativeStoreBillingAvailable } from './storeBillingClient';
import { SubscriptionSheet, type SubscriptionSheetActionProps } from './SubscriptionSheet';
import { closeSubscriptionSheet, useSubscriptionSheetState } from './subscriptionSheetStore';

const UNAVAILABLE_NOTICE_KEYS = {
  loading: 'cloud.billing.verifyingMethods',
  unsupported: 'cloud.billing.methodsUnsupported',
  error: 'cloud.billing.errorServiceUnavailable',
  legacy_session: 'cloud.billing.legacySession',
  invalid_channel: 'cloud.billing.purchasesDisabled',
  purchase_disabled: 'cloud.billing.purchasesDisabled',
  method_not_implemented: 'cloud.billing.storeNotReady',
  region_unavailable: 'cloud.billing.purchasesDisabled',
} as const satisfies Record<CloudBillingUnavailableReason, string>;

type BillingAction = 'submitting' | 'restoring';
type StoreProducts = {
  key?: string;
  status: 'idle' | 'loading' | 'ready' | 'error';
  byPlanId: Record<string, StoreProductInfo>;
};

function billingErrorKey(code: string | undefined) {
  switch (code) {
    case 'AUTH_REQUIRED':
    case 'SESSION_EXPIRED':
    case 'REAUTH_REQUIRED':
      return 'cloud.billing.errorReauthRequired';
    case 'PAYMENT_METHOD_UNAVAILABLE':
    case 'STORE_PROVIDER_UNAVAILABLE':
      return 'cloud.billing.errorMethodUnavailable';
    case 'STORE_PURCHASE_NOT_VERIFIED':
      return 'cloud.billing.errorPurchaseNotVerified';
    case 'RATE_LIMITED':
      return 'cloud.billing.errorRateLimited';
    case 'ALIPAY_CHECKOUT_UNAVAILABLE':
    case 'CLOUD_SERVICE_UNAVAILABLE':
      return 'cloud.billing.errorServiceUnavailable';
  }
}

export function CloudSubscriptionSheetHost() {
  const sheet = useSubscriptionSheetState();
  const { cloud, state: cloudState } = useCloud();
  const { state: account } = useAccount();
  const router = useRouter();
  const { toast } = useToast();
  const { t } = useTranslation();
  const { isEnterprise, isSignedIn } = account;
  const { kind, run } = useAsyncAction<BillingAction>({ mode: 'drop' });
  const pendingReturnRef = useRef(false);

  useEffect(() => {
    if (isEnterprise || !isSignedIn) {
      pendingReturnRef.current = false;
      return;
    }
    const subscription = AppState.addEventListener('change', (state) => {
      if (state !== 'active') return;
      if (pendingReturnRef.current) {
        pendingReturnRef.current = false;
        void refreshCloudBillingAccount(cloud).catch(() => {});
      } else if (sheet.open) {
        void cloud.refreshBillingMethods?.('if-stale').catch(() => {});
      }
    });
    return () => subscription.remove();
  }, [cloud, isEnterprise, isSignedIn, sheet.open]);

  useEffect(() => {
    if (!sheet.open) return;
    if (isEnterprise) {
      closeSubscriptionSheet();
    } else if (isSignedIn) {
      void cloud.refresh('if-stale').catch(() => {});
      void cloud.refreshBillingMethods?.('if-stale').catch(() => {});
    }
  }, [cloud, isEnterprise, isSignedIn, sheet.open]);

  const accountId = cloudState.account?.account.id;
  const billingState = cloudState.billing;
  const resolution = resolveCloudBillingResolution({
    platform: Platform.OS,
    distributionChannel: cloudState.distributionChannel ?? null,
    billingState,
  });
  const { storeChannel } = resolution;
  const mappings = storeChannel ? getStoreProductMappings(billingState, storeChannel) : [];
  const storeProductsKey =
    sheet.open &&
    !isEnterprise &&
    isSignedIn &&
    accountId &&
    storeChannel &&
    mappings.length > 0 &&
    isNativeStoreBillingAvailable(Platform.OS)
      ? JSON.stringify([accountId, storeChannel, mappings])
      : undefined;
  const [storeProducts, setStoreProducts] = useState<StoreProducts>({
    status: 'idle',
    byPlanId: {},
  });
  if (storeProducts.key !== storeProductsKey) {
    setStoreProducts({
      key: storeProductsKey,
      status: storeProductsKey ? 'loading' : 'idle',
      byPlanId: {},
    });
  }
  const queryStoreProducts = useEffectEvent(async () => {
    const native = getNativeStoreBilling();
    if (!native) return {};
    const products = await native.getProducts(
      mappings.map(({ product_id, base_plan_id }) => ({
        productId: product_id,
        basePlanId: base_plan_id,
      })),
    );
    return Object.fromEntries(
      mappings.flatMap((mapping) => {
        const product = products.find(
          (item) =>
            item.productId === mapping.product_id &&
            (!mapping.base_plan_id || !item.basePlanId || item.basePlanId === mapping.base_plan_id),
        );
        return product ? [[mapping.plan_id, product] as const] : [];
      }),
    );
  });
  useEffect(() => {
    if (!storeProductsKey) return;
    let cancelled = false;
    void queryStoreProducts().then(
      (byPlanId) => {
        if (!cancelled) setStoreProducts({ key: storeProductsKey, status: 'ready', byPlanId });
      },
      () => {
        if (!cancelled) setStoreProducts({ key: storeProductsKey, status: 'error', byPlanId: {} });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [storeProductsKey]);

  const summary = selectCloudSubscriptionSummary(cloudState, {
    isEnterprise,
    requestedModelId: sheet.request?.modelId,
  });

  function createCheckoutAdapter() {
    return createCloudBillingCheckoutAdapter({
      cloud,
      markReturnPending: () => {
        pendingReturnRef.current = true;
      },
      clearReturnPending: () => {
        pendingReturnRef.current = false;
      },
    });
  }

  async function runBillingAction(
    action: BillingAction,
    operation: () => Promise<CloudBillingActionResult>,
  ) {
    const outcome = await run(operation, { kind: action });
    if (outcome.status !== 'completed') return;
    const { code, status } = outcome.value;
    switch (status) {
      case 'not_configured':
        toast.show({ label: t('cloud.billing.storeNotReady') });
        break;
      case 'synced_active':
        toast.show({ label: t('cloud.billing.restoredActive'), variant: 'success' });
        break;
      case 'no_active_entitlement':
        toast.show({ label: t('cloud.billing.noActivePurchase') });
        break;
      case 'purchased_active':
        toast.show({ label: t('cloud.billing.purchaseSuccess'), variant: 'success' });
        break;
      case 'pending':
        toast.show({ label: t('cloud.billing.purchasePending') });
        break;
      case 'unverified':
        toast.show({ label: t('cloud.billing.errorPurchaseNotVerified'), variant: 'danger' });
        break;
      case 'product_unavailable':
        toast.show({ label: t('cloud.billing.storeProductUnavailable') });
        break;
      case 'failed':
        if (code === 'PAYMENT_METHOD_UNAVAILABLE' || code === 'STORE_PROVIDER_UNAVAILABLE')
          void cloud.refreshBillingMethods?.('manual').catch(() => {});
        toast.show({
          label: t(
            billingErrorKey(code) ??
              (action === 'restoring'
                ? 'cloud.billing.restoreFailed'
                : 'cloud.billing.checkoutFailed'),
          ),
          variant: 'danger',
        });
        break;
    }
  }

  function resolveActions(plan: CloudPlanSummary | undefined): SubscriptionSheetActionProps {
    const {
      manageUrl,
      packageMethod,
      primaryMethod,
      primarySurface,
      supportsRestore,
      unavailableReason,
    } = resolution;
    const sharedActions = {
      isPrimaryBusy: kind === 'submitting',
      isRestoreBusy: kind === 'restoring',
      showRestore: supportsRestore,
      onRestore: () => {
        void runBillingAction('restoring', () =>
          createCheckoutAdapter().restorePurchases({ storeChannel }),
        );
      },
    };
    if (summary.isSubscribed) {
      return {
        ...sharedActions,
        channelSummaryLabel: packageMethod
          ? t(cloudBillingMethodLabelKey(packageMethod))
          : undefined,
        isPrimaryDisabled: !manageUrl,
        legalFootnote: manageUrl ? t('cloud.billing.managePlatformNote') : undefined,
        onPrimaryAction: manageUrl
          ? () => {
              void runBillingAction('submitting', () =>
                createCheckoutAdapter().openManageSubscription({ manageUrl }),
              );
            }
          : undefined,
      };
    }

    const requiresSignIn =
      unavailableReason === 'legacy_session' || cloudState.accountIssue === 'reauth_required';
    const planUnavailable = primarySurface === 'web' && plan?.purchase_available === false;
    let isPrimaryDisabled = requiresSignIn
      ? false
      : !resolution.canPurchase || planUnavailable || Boolean(cloudState.accountIssue);
    const isStorePurchase = storeChannel && primaryMethod === storeChannel;
    const storeProduct =
      plan && Object.hasOwn(storeProducts.byPlanId, plan.id)
        ? storeProducts.byPlanId[plan.id]
        : undefined;
    let unavailableNotice: string | undefined;
    if (cloudState.accountIssue === 'reauth_required') {
      unavailableNotice = t('cloud.billing.errorReauthRequired');
    } else if (cloudState.accountIssue === 'account_disabled') {
      unavailableNotice = t('cloud.billing.purchasesDisabled');
    } else if (unavailableReason) {
      const errorKey =
        billingState?.phase === 'error' ? billingErrorKey(billingState.code) : undefined;
      unavailableNotice = t(errorKey ?? UNAVAILABLE_NOTICE_KEYS[unavailableReason]);
    } else if (planUnavailable) {
      unavailableNotice = t('cloud.billing.planUnavailable');
    } else if (isStorePurchase && !cloudState.accountIssue && !storeProduct) {
      isPrimaryDisabled = true;
      const isLoading =
        storeProducts.status === 'loading' ||
        (storeProducts.status === 'idle' && Boolean(storeProductsKey));
      unavailableNotice = isLoading
        ? t('cloud.billing.loadingStoreProducts')
        : t('cloud.billing.storeProductUnavailable');
    }

    const primaryCtaKey =
      primaryMethod === 'alipay_web'
        ? 'cloud.billing.subscribeAlipay'
        : primaryMethod === 'stripe_web'
          ? 'cloud.billing.subscribeWeb'
          : undefined;
    const openReSignIn = () => {
      closeSubscriptionSheet();
      router.push(accountSignInHref('/settings'));
    };
    return {
      ...sharedActions,
      isPrimaryDisabled,
      unavailableNotice,
      legalFootnote: isStorePurchase ? t('cloud.billing.managePlatformNote') : undefined,
      priceOverrideLabel: isStorePurchase ? storeProduct?.displayPrice : undefined,
      primaryCtaLabel: requiresSignIn
        ? t('account.login.reSignIn')
        : primaryCtaKey
          ? t(primaryCtaKey)
          : undefined,
      showExternalIcon: !isPrimaryDisabled && !requiresSignIn && primarySurface === 'web',
      onPrimaryAction: requiresSignIn
        ? openReSignIn
        : isPrimaryDisabled
          ? undefined
          : (selectedPlan) => {
              void runBillingAction('submitting', () =>
                createCheckoutAdapter().startPurchase({
                  planId: selectedPlan?.id,
                  resolution,
                  billingState,
                  storeProduct,
                }),
              );
            },
    };
  }

  return (
    <>
      <CloudStoreBillingBridge
        accountId={accountId}
        isEnterprise={isEnterprise}
        isSignedIn={isSignedIn}
        storeChannel={storeChannel}
      />
      {!isEnterprise && (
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
      )}
    </>
  );
}
