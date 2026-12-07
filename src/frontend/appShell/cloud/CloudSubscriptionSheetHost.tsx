import { useToast } from '@cherrystudio/ui/components';
import { useRouter } from 'expo-router';
import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AppState, Platform } from 'react-native';

import { accountSignInHref, useAccount } from '@/frontend/appShell/account';
import { useAsyncAction } from '@/frontend/hooks/useAsyncAction';
import { useCloud } from '@/frontend/hooks/useCloud';

import { getNativeStoreBilling, type StoreProductInfo } from '../../../../modules/store-billing';
import { AlipayCheckoutPanel } from './AlipayCheckoutPanel';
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
import { useAlipayCheckout } from './useAlipayCheckout';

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
    case 'ALIPAY_QUOTE_EXPIRED':
      return 'cloud.alipay.quoteExpired';
    case 'ALIPAY_CONTACT_REQUIRED':
      return 'cloud.alipay.contactRequired';
    case 'ALIPAY_AGREEMENT_UNAVAILABLE':
      return 'cloud.alipay.agreementsUnavailable';
    case 'ALIPAY_PLAN_NOT_PURCHASABLE':
      return 'cloud.alipay.planUnavailable';
    case 'ALIPAY_PURCHASE_NOT_FOUND':
      return 'cloud.alipay.orderNotFound';
    case 'ALIPAY_PURCHASE_CHANNEL_MISMATCH':
      return 'cloud.alipay.channelMismatch';
    case 'ALIPAY_PURCHASE_NOT_REFRESHABLE':
    case 'ALIPAY_PURCHASE_NOT_CANCELLABLE':
      return 'cloud.alipay.checkStatus';
    case 'ALIPAY_PURCHASE_CONFLICT':
      return 'cloud.alipay.confirming';
    case 'ALIPAY_ACQUISITION_PAUSED':
    case 'ALIPAY_CHANNEL_NOT_READY':
    case 'ALIPAY_CHECKOUT_UNAVAILABLE':
      return 'cloud.alipay.checkoutUnavailable';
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
  const [selectedPlanState, setSelectedPlanState] = useState<{
    request: typeof sheet.request;
    id: string;
  }>();
  if (selectedPlanState && (!sheet.open || selectedPlanState.request !== sheet.request)) {
    setSelectedPlanState(undefined);
  }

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
  const { distributionChannel, primaryMethod, secondaryMethods, storeChannel } = resolution;
  const supportsAlipay =
    distributionChannel === 'production-apk' ||
    distributionChannel === 'production-domestic-stores';
  const alipayOrigin =
    supportsAlipay && isSignedIn && !isEnterprise ? cloudState.apiOrigin : undefined;
  const hasAlipayAction = primaryMethod === 'alipay_app' || secondaryMethods.includes('alipay_app');
  const canStartAlipay = Boolean(
    alipayOrigin &&
    accountId &&
    hasAlipayAction &&
    !cloudState.accountIssue &&
    cloud.getAlipayQuote &&
    cloud.createAlipayPurchase &&
    cloud.checkAlipayPurchase &&
    cloud.getAlipayPurchase,
  );
  const summary = selectCloudSubscriptionSummary(cloudState, {
    isEnterprise,
    requestedModelId: sheet.request?.modelId,
  });
  const preferredPlanId = sheet.request?.planId ?? summary.featuredAvailablePlan?.id;
  const currentSelectionId =
    selectedPlanState?.request === sheet.request ? selectedPlanState.id : preferredPlanId;
  const selectedPlan =
    summary.availablePaidPlans.find((plan) => plan.id === currentSelectionId) ??
    summary.featuredAvailablePlan ??
    summary.availablePaidPlans[0];
  const activePlanId = summary.isSubscribed ? summary.activePlan?.id : selectedPlan?.id;
  const alipay = useAlipayCheckout({
    cloud,
    apiOrigin: alipayOrigin,
    accountId,
    planId: activePlanId,
    sheetOpen: sheet.open,
    canStart: canStartAlipay,
  });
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

  function openReSignIn() {
    closeSubscriptionSheet();
    router.push(accountSignInHref('/settings'));
  }

  function beginAlipay(plan?: CloudPlanSummary) {
    if (plan && !kind) alipay.begin({ planId: plan.id, planTitle: plan.display_name });
  }

  function closeSheet() {
    alipay.dismiss();
    closeSubscriptionSheet();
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
    const alipayView = alipay.view;
    if (alipayView) {
      const outcome = alipayView.type === 'outcome' ? alipayView.outcome : undefined;
      const errorKey = billingErrorKey(outcome?.code);
      const webContinueErrorCode =
        alipayView.type === 'outcome' ? alipayView.webContinueErrorCode : undefined;
      const webContinueErrorKey =
        webContinueErrorCode === 'CLOUD_SERVICE_UNAVAILABLE'
          ? 'cloud.billing.checkoutFailed'
          : webContinueErrorCode
            ? (billingErrorKey(webContinueErrorCode) ?? 'cloud.billing.checkoutFailed')
            : undefined;
      return {
        checkoutPanel: (
          <AlipayCheckoutPanel
            busy={alipay.busy}
            canConfirm={canStartAlipay && !summary.isSubscribed}
            canContinueOnWeb={
              primaryMethod === 'alipay_web' || secondaryMethods.includes('alipay_web')
            }
            errorLabel={errorKey ? t(errorKey) : undefined}
            onConfirm={alipay.submit}
            onContinueOnWeb={alipay.continueOnWeb}
            onDismiss={() => {
              if (!alipay.dismiss()) closeSubscriptionSheet();
            }}
            onOpenAccountCenter={() => {
              void alipay.openAccountCenter().catch(() => {
                toast.show({ label: t('cloud.billing.checkoutFailed'), variant: 'danger' });
              });
            }}
            onPurchaseAction={alipay.purchaseAction}
            onRetryQuote={() => {
              if (alipayView.type === 'outcome' && alipayView.retryQuote)
                alipay.begin(alipayView.retryQuote);
            }}
            onSignIn={cloudState.accountIssue === 'reauth_required' ? openReSignIn : undefined}
            view={alipayView}
            webContinueErrorLabel={webContinueErrorKey ? t(webContinueErrorKey) : undefined}
          />
        ),
      };
    }
    if (summary.isSubscribed) {
      const webManageUrl =
        !storeChannel && alipayOrigin && unavailableReason !== 'invalid_channel'
          ? `${alipayOrigin}/account`
          : undefined;
      const effectiveManageUrl = manageUrl ?? webManageUrl;
      return {
        ...sharedActions,
        channelSummaryLabel: packageMethod
          ? t(cloudBillingMethodLabelKey(packageMethod))
          : undefined,
        isPrimaryDisabled: !effectiveManageUrl,
        showExternalIcon: Boolean(effectiveManageUrl && !storeChannel),
        legalFootnote: manageUrl
          ? t('cloud.billing.managePlatformNote')
          : webManageUrl
            ? t('cloud.billing.manageWebNote')
            : undefined,
        onPrimaryAction: effectiveManageUrl
          ? () => {
              void runBillingAction('submitting', () =>
                createCheckoutAdapter().openManageSubscription({ manageUrl: effectiveManageUrl }),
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
    if (primaryMethod === 'alipay_app' && !requiresSignIn)
      isPrimaryDisabled = !canStartAlipay || !plan || Boolean(kind);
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
          : primaryMethod === 'alipay_app'
            ? 'cloud.billing.channelAlipayApp'
            : undefined;
    const showSecondaryAlipay =
      !requiresSignIn && resolution.secondaryMethods.includes('alipay_app');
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
      secondaryCtaLabel: showSecondaryAlipay ? t('cloud.billing.channelAlipayApp') : undefined,
      isSecondaryDisabled: !canStartAlipay,
      onSecondaryAction: showSecondaryAlipay ? beginAlipay : undefined,
      showExternalIcon: !isPrimaryDisabled && !requiresSignIn && primarySurface === 'web',
      onPrimaryAction: requiresSignIn
        ? openReSignIn
        : isPrimaryDisabled
          ? undefined
          : primaryMethod === 'alipay_app'
            ? beginAlipay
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
          onClose={closeSheet}
          onSelectPlan={(id) => setSelectedPlanState({ request: sheet.request, id })}
          onSignIn={() => {
            closeSubscriptionSheet();
            router.push(accountSignInHref('/settings'));
          }}
          open={sheet.open}
          request={sheet.request}
          selectedPlanId={selectedPlan?.id}
          summary={summary}
        />
      )}
    </>
  );
}
