import { useToast } from '@cherrystudio/ui/components';
import { useGlobalSearchParams, usePathname, useRouter, useSegments } from 'expo-router';
import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AppState, Platform } from 'react-native';

import {
  accountSessionReturnTo,
  accountSignInHref,
  isAccountRoute,
  readAccountReturnTo,
  useAccount,
} from '@/frontend/appShell/account';
import { useAsyncAction } from '@/frontend/hooks/useAsyncAction';
import { useCloud } from '@/frontend/hooks/useCloud';
import { getSingleRouteParam } from '@/frontend/utils/routeParams';

import { getNativeStoreBilling, type StoreProductInfo } from '../../../../modules/store-billing';
import { AlipayCheckoutPanel, AlipayQuoteFooter } from './AlipayCheckoutPanel';
import {
  type CloudBillingUnavailableReason,
  getStoreProductMappings,
  resolveCloudBillingResolution,
} from './billingChannel';
import {
  type CloudBillingActionResult,
  createCloudBillingCheckoutAdapter,
  refreshCloudBillingAccount,
} from './billingCheckoutAdapter';
import { formatStoreBillingPeriod, formatSubscriptionPrice } from './cloudQuotaFormatting';
import { CloudStoreBillingBridge } from './CloudStoreBillingBridge';
import { type CloudPlanSummary, selectCloudSubscriptionSummary } from './cloudSubscriptionSummary';
import { isNativeStoreBillingAvailable } from './storeBillingClient';
import { SubscriptionSheet, type SubscriptionSheetActionProps } from './SubscriptionSheet';
import {
  clearSubscriptionLoginReturn,
  closeSubscriptionSheet,
  consumeSubscriptionLoginReturn,
  matchesSubscriptionLoginReturn,
  openSubscriptionSheet,
  rememberSubscriptionLoginReturn,
  useSubscriptionSheetState,
} from './subscriptionSheetStore';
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
  const pathname = usePathname();
  const { subscriptionReturn, ...routeParams } = useGlobalSearchParams();
  const segments = useSegments();
  const returnToken = getSingleRouteParam(subscriptionReturn);
  const returnTo = readAccountReturnTo(pathname)
    ? accountSessionReturnTo(pathname, routeParams, segments)
    : '/settings';
  const { toast } = useToast();
  const { t, i18n } = useTranslation();
  const { isEnterprise, isSignedIn, needsSignIn } = account;
  const isRestoring = account.isRestoringSession || account.isRestoringCommunitySession;
  const { kind, run } = useAsyncAction<BillingAction>({ mode: 'drop' });
  const pendingReturnRef = useRef(false);
  const iosLaunchedSessionRef = useRef(false);
  const sawAccountRoute = useRef(false);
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
  const requestedPlanId =
    selectedPlanState?.request === sheet.request ? selectedPlanState.id : sheet.request?.planId;
  const summary = selectCloudSubscriptionSummary(cloudState, {
    isEnterprise,
    requestedModelId: sheet.request?.modelId,
    selectedPlanId: requestedPlanId,
  });
  useEffect(() => {
    if (isEnterprise) {
      clearSubscriptionLoginReturn();
      return;
    }
    if (isAccountRoute(pathname)) {
      sawAccountRoute.current = true;
      return;
    }
    if (isRestoring) return;

    const matchesReturn = matchesSubscriptionLoginReturn(pathname, returnToken);
    if (!isSignedIn) {
      if (sawAccountRoute.current || matchesReturn) {
        clearSubscriptionLoginReturn();
        if (returnToken) router.setParams?.({ subscriptionReturn: undefined });
      }
      sawAccountRoute.current = false;
      if (sheet.open && sheet.request) {
        const destination = rememberSubscriptionLoginReturn(returnTo, sheet.request);
        closeSubscriptionSheet();
        router.push(accountSignInHref(destination, { cancelTo: returnTo }));
      }
      return;
    }
    sawAccountRoute.current = false;
    if (!matchesReturn || needsSignIn || cloudState.accountIssue || cloudState.phase !== 'ready')
      return;
    const request = consumeSubscriptionLoginReturn(pathname, returnToken);
    router.setParams?.({ subscriptionReturn: undefined });
    if (!request) return;
    if (summary.isSubscribed && request.source === 'settings') router.push('/settings/usage');
    else openSubscriptionSheet(request);
  }, [
    cloudState.accountIssue,
    cloudState.phase,
    isEnterprise,
    isRestoring,
    isSignedIn,
    needsSignIn,
    pathname,
    returnTo,
    returnToken,
    router,
    sheet.open,
    sheet.request,
    summary.isSubscribed,
  ]);

  const selectedPlan =
    summary.availablePaidPlans.find((plan) => plan.id === requestedPlanId) ??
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
  const nativeStore = getNativeStoreBilling();
  const useIosNativeManage = Boolean(
    Platform.OS === 'ios' &&
    storeChannel === 'app_store' &&
    isSignedIn &&
    !isEnterprise &&
    !cloudState.accountIssue &&
    summary.isSubscribed &&
    nativeStore?.showManageSubscriptions,
  );
  const webManageUrl =
    supportsAlipay &&
    !storeChannel &&
    alipayOrigin &&
    resolution.unavailableReason !== 'invalid_channel'
      ? `${alipayOrigin}/account`
      : undefined;
  const hasSecondaryWebCheckoutMethod =
    secondaryMethods.includes('alipay_web') || secondaryMethods.includes('stripe_web');
  const storeProductsKey =
    sheet.open &&
    !isEnterprise &&
    isSignedIn &&
    accountId &&
    storeChannel &&
    !useIosNativeManage &&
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

  const launchIosNativeManage = useEffectEvent(async () => {
    await runBillingAction('submitting', () =>
      createCheckoutAdapter().openManageSubscription({
        manageUrl: resolution.manageUrl,
        storeChannel: 'app_store',
      }),
    );
    closeSubscriptionSheet();
  });
  useEffect(() => {
    if (!sheet.open) {
      iosLaunchedSessionRef.current = false;
    } else if (useIosNativeManage && !iosLaunchedSessionRef.current) {
      iosLaunchedSessionRef.current = true;
      void launchIosNativeManage();
    }
  }, [sheet.open, useIosNativeManage]);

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
    const { manageUrl, primaryMethod, primarySurface, supportsRestore, unavailableReason } =
      resolution;
    const storeProduct =
      plan && Object.hasOwn(storeProducts.byPlanId, plan.id)
        ? storeProducts.byPlanId[plan.id]
        : undefined;
    const formattedStorePrice = storeProduct
      ? formatStoreBillingPeriod(storeProduct.billingPeriod, storeProduct.displayPrice, t)
      : undefined;
    const sharedActions = {
      storeChannel,
      isPrimaryBusy: kind === 'submitting',
      isRestoreBusy: kind === 'restoring',
      priceOverrideLabel: formattedStorePrice?.combinedLabel,
      storeIntervalLabel: formattedStorePrice?.intervalLabel,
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
      const price =
        alipayView.type === 'quote'
          ? summary.availablePaidPlans.find((plan) => plan.id === alipayView.selection.planId)
              ?.subscription_price
          : undefined;
      const intervalLabel = price
        ? formatSubscriptionPrice(price, i18n.resolvedLanguage ?? i18n.language, t).intervalLabel
        : undefined;
      return {
        checkoutPanel: {
          showPlanTabs: alipayView.type === 'outcome',
          body: (
            <AlipayCheckoutPanel
              busy={alipay.busy}
              canConfirm={canStartAlipay && !summary.isSubscribed}
              canContinueOnWeb={
                primaryMethod === 'alipay_web' || secondaryMethods.includes('alipay_web')
              }
              errorLabel={errorKey ? t(errorKey) : undefined}
              intervalLabel={intervalLabel}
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
          footer:
            alipayView.type === 'quote' ? (
              <AlipayQuoteFooter
                busy={alipay.busy}
                canConfirm={canStartAlipay && !summary.isSubscribed}
                onConfirm={alipay.submit}
                quote={alipayView.quote}
              />
            ) : undefined,
        },
      };
    }
    const requiresSignIn =
      unavailableReason === 'legacy_session' || cloudState.accountIssue === 'reauth_required';
    if (requiresSignIn) {
      return {
        ...sharedActions,
        primaryCtaLabel: t('account.login.reSignIn'),
        unavailableNotice: t(
          unavailableReason === 'legacy_session'
            ? 'cloud.billing.legacySession'
            : 'cloud.billing.errorReauthRequired',
        ),
        onPrimaryAction: openReSignIn,
      };
    }

    if (summary.isSubscribed) {
      const effectiveManageUrl = manageUrl ?? webManageUrl;
      return {
        ...sharedActions,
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
                createCheckoutAdapter().openManageSubscription({
                  manageUrl: effectiveManageUrl,
                  storeChannel,
                }),
              );
            }
          : undefined,
      };
    }

    const planUnavailable = primarySurface === 'web' && plan?.purchase_available === false;
    const isStorePurchase = Boolean(storeChannel && primaryMethod === storeChannel);
    const loadingStoreProduct =
      isStorePurchase && Boolean(storeProductsKey) && storeProducts.status === 'loading';
    const isBillingLoading = unavailableReason === 'loading' || loadingStoreProduct;
    const isPrimaryDisabled =
      !resolution.canPurchase ||
      Boolean(cloudState.accountIssue) ||
      planUnavailable ||
      !plan ||
      (primaryMethod === 'alipay_app' && !canStartAlipay) ||
      (isStorePurchase && !storeProduct);
    let unavailableNotice: string | undefined;
    if (cloudState.accountIssue === 'account_disabled') {
      unavailableNotice = t('cloud.billing.purchasesDisabled');
    } else if (unavailableReason) {
      const errorKey =
        billingState?.phase === 'error' ? billingErrorKey(billingState.code) : undefined;
      unavailableNotice = t(errorKey ?? UNAVAILABLE_NOTICE_KEYS[unavailableReason]);
    } else if (planUnavailable) {
      unavailableNotice = t('cloud.billing.planUnavailable');
    } else if (isStorePurchase && !storeProduct) {
      unavailableNotice = t(
        loadingStoreProduct
          ? 'cloud.billing.loadingStoreProducts'
          : 'cloud.billing.storeProductUnavailable',
      );
    }

    const secondaryWebPlanId =
      supportsAlipay &&
      !isBillingLoading &&
      primarySurface === 'native' &&
      hasSecondaryWebCheckoutMethod &&
      !cloudState.accountIssue &&
      cloud.createWebCheckout &&
      plan &&
      plan.purchase_available !== false
        ? plan.id
        : undefined;
    return {
      ...sharedActions,
      isPrimaryDisabled,
      isBillingLoading,
      showExternalIcon: !isPrimaryDisabled && primarySurface === 'web',
      unavailableNotice,
      legalFootnote: storeChannel ? t('cloud.billing.managePlatformNote') : undefined,
      storeDescription: isStorePurchase ? storeProduct?.description : undefined,
      onRestore: supportsRestore
        ? () => {
            void runBillingAction('restoring', () =>
              createCheckoutAdapter().restorePurchases({ storeChannel }),
            );
          }
        : undefined,
      onWebCheckout: secondaryWebPlanId
        ? () => {
            void runBillingAction('submitting', () =>
              createCheckoutAdapter().startWebCheckout({ planId: secondaryWebPlanId }),
            );
          }
        : undefined,
      onPrimaryAction: isPrimaryDisabled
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
      {!isEnterprise && isSignedIn && !useIosNativeManage ? (
        <SubscriptionSheet
          account={account}
          actionProps={resolveActions}
          onClose={closeSheet}
          onSelectPlan={(id) => setSelectedPlanState({ request: sheet.request, id })}
          open={sheet.open}
          request={sheet.request}
          selectedPlanId={selectedPlan?.id}
          summary={summary}
        />
      ) : null}
    </>
  );
}
