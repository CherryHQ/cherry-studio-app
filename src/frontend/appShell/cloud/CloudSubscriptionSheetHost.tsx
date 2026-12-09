import { useToast } from '@cherrystudio/ui/components';
import { useGlobalSearchParams, usePathname, useRouter, useSegments } from 'expo-router';
import {
  type Dispatch,
  type RefObject,
  type SetStateAction,
  useCallback,
  useEffect,
  useEffectEvent,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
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
import { getActiveCloudEntitlements } from '@/shared/contracts/cloud';

import { getNativeStoreBilling, type StoreProductInfo } from '../../../../modules/store-billing';
import { type AlipayLaunchResult } from './alipayCheckoutController';
import { AlipayCheckoutPanel, AlipayQuoteFooter, AlipayResumeFooter } from './AlipayCheckoutPanel';
import {
  canShowCloudUpgradeEntries,
  type CloudBillingUnavailableReason,
  getStoreProductMappings,
  resolveCloudBillingResolution,
} from './billingChannel';
import {
  type CloudBillingActionResult,
  createCloudBillingCheckoutAdapter,
  refreshCloudBillingAccount,
  storeBillingErrorKey,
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
  getSubscriptionSheetState,
  matchesSubscriptionLoginReturn,
  openSubscriptionSheet,
  rememberSubscriptionLoginReturn,
  type SubscriptionSheetRequest,
  type SubscriptionSheetState,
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

const STORE_PRODUCTS_TTL_MS = 60_000;

type BillingAction = 'submitting' | 'restoring';
type StoreProducts = {
  key: string;
  status: 'ready' | 'error';
  byPlanId: Record<string, StoreProductInfo>;
  fetchedAt: number;
  complete: boolean;
};
type SheetPresentation = {
  request: SubscriptionSheetRequest;
  wasSubscribedOnOpen: boolean;
  isPresented: boolean;
};
type ReSignIn = (request: SubscriptionSheetRequest | null) => void;

function billingErrorKey(code: string | undefined) {
  switch (code) {
    case 'ALIPAY_LAUNCH_FAILED':
      return 'cloud.billing.checkoutFailed';
    case 'ALIPAY_QUOTE_EXPIRED':
      return 'cloud.alipay.quoteExpired';
    case 'ALIPAY_CONTACT_REQUIRED':
      return 'cloud.alipay.contactRequired';
    case 'ALIPAY_AGREEMENT_UNAVAILABLE':
      return 'cloud.alipay.agreementsUnavailable';
    case 'ALIPAY_PLAN_NOT_PURCHASABLE':
      return 'cloud.alipay.planUnavailable';
    case 'ALIPAY_PURCHASE_CONFLICT':
    case 'ALIPAY_PURCHASE_NOT_CANCELLABLE':
    case 'ALIPAY_PURCHASE_NOT_REFRESHABLE':
    case 'ALIPAY_PURCHASE_CHANNEL_MISMATCH':
      return 'cloud.alipay.pendingOrderConflict';
    case 'ALIPAY_ACQUISITION_PAUSED':
    case 'ALIPAY_CHANNEL_NOT_READY':
    case 'ALIPAY_CHECKOUT_UNAVAILABLE':
      return 'cloud.alipay.checkoutUnavailable';
    default:
      return storeBillingErrorKey(code);
  }
}

export function CloudSubscriptionSheetHost() {
  const pendingReturnRef = useRef(false);
  const reSignInRef = useRef<ReSignIn>(null);
  const retryStoreProductsRef = useRef<() => void>(null);
  return (
    <>
      <CloudSubscriptionLoginReturnObserver reSignInRef={reSignInRef} />
      <CloudSubscriptionBillingBridgeHost
        pendingReturnRef={pendingReturnRef}
        retryStoreProductsRef={retryStoreProductsRef}
      />
      <CloudSubscriptionSheetPresentation
        pendingReturnRef={pendingReturnRef}
        reSignInRef={reSignInRef}
        retryStoreProductsRef={retryStoreProductsRef}
      />
    </>
  );
}

function CloudSubscriptionLoginReturnObserver({
  reSignInRef,
}: {
  reSignInRef: RefObject<ReSignIn | null>;
}) {
  const sheet = useSubscriptionSheetState();
  const { state: cloudState } = useCloud();
  const { state: account } = useAccount();
  const router = useRouter();
  const pathname = usePathname();
  const { subscriptionReturn, ...routeParams } = useGlobalSearchParams();
  const segments = useSegments();
  const returnToken = getSingleRouteParam(subscriptionReturn);
  const returnTo = readAccountReturnTo(pathname)
    ? accountSessionReturnTo(pathname, routeParams, segments)
    : '/settings';
  const { isEnterprise, isSignedIn, needsSignIn } = account;
  const isRestoring = account.isRestoringSession || account.isRestoringCommunitySession;
  const sawAccountRoute = useRef(false);
  const isSubscribed = getActiveCloudEntitlements(cloudState).length > 0;
  const hideUpgradeSheet =
    !isSubscribed &&
    !canShowCloudUpgradeEntries({
      platform: Platform.OS,
      distributionChannel: cloudState.distributionChannel ?? null,
      billingState: cloudState.billing,
    });

  useImperativeHandle(
    reSignInRef,
    () => (request) => {
      const destination = request ? rememberSubscriptionLoginReturn(returnTo, request) : returnTo;
      closeSubscriptionSheet();
      router.push(accountSignInHref(destination, { purpose: 'sign-in', cancelTo: returnTo }));
    },
    [returnTo, router],
  );

  useEffect(() => {
    if (isEnterprise || hideUpgradeSheet) {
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
    if (isSubscribed && request.source === 'settings') router.push('/settings/usage');
    else openSubscriptionSheet(request);
  }, [
    cloudState.accountIssue,
    cloudState.phase,
    hideUpgradeSheet,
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
    isSubscribed,
  ]);

  return null;
}

function CloudSubscriptionBillingBridgeHost({
  pendingReturnRef,
  retryStoreProductsRef,
}: {
  pendingReturnRef: RefObject<boolean>;
  retryStoreProductsRef: RefObject<(() => void) | null>;
}) {
  const { cloud, state } = useCloud();
  const { state: account } = useAccount();
  const { isEnterprise, isSignedIn } = account;
  const { distributionChannel, storeChannel } = resolveCloudBillingResolution({
    platform: Platform.OS,
    distributionChannel: state.distributionChannel ?? null,
    billingState: state.billing,
  });
  const foregroundContext = useRef({ cloud, distributionChannel, isEnterprise, isSignedIn });
  useLayoutEffect(() => {
    foregroundContext.current = { cloud, distributionChannel, isEnterprise, isSignedIn };
    if (isEnterprise || !isSignedIn) pendingReturnRef.current = false;
  }, [cloud, distributionChannel, isEnterprise, isSignedIn, pendingReturnRef]);
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (appState) => {
      const current = foregroundContext.current;
      if (appState !== 'active' || current.isEnterprise || !current.isSignedIn) return;
      const { open } = getSubscriptionSheetState();
      if (pendingReturnRef.current) {
        pendingReturnRef.current = false;
        void refreshCloudBillingAccount(current.cloud).catch(() => {});
      } else if (open || current.distributionChannel === 'production-google-play') {
        void current.cloud.refreshBillingMethods?.('if-stale').catch(() => {});
      }
      if (open) retryStoreProductsRef.current?.();
    });
    return () => subscription.remove();
  }, [pendingReturnRef, retryStoreProductsRef]);

  return (
    <CloudStoreBillingBridge
      accountId={state.account?.account.id}
      isEnterprise={isEnterprise}
      isSignedIn={isSignedIn}
      storeChannel={storeChannel}
    />
  );
}

function CloudSubscriptionSheetPresentation({
  pendingReturnRef,
  reSignInRef,
  retryStoreProductsRef,
}: {
  pendingReturnRef: RefObject<boolean>;
  reSignInRef: RefObject<ReSignIn | null>;
  retryStoreProductsRef: RefObject<(() => void) | null>;
}) {
  const sheet = useSubscriptionSheetState();
  const [presentation, setPresentation] = useState<SheetPresentation>();
  const [cachedStoreProducts, setCachedStoreProducts] = useState<StoreProducts>();
  // Store actions can finish and report feedback after the sheet is dismissed.
  const billingAction = useAsyncAction<BillingAction>({ mode: 'drop' });

  if (!sheet.open && !presentation?.isPresented) return null;
  return (
    <CloudSubscriptionSheetContent
      billingAction={billingAction}
      cachedStoreProducts={cachedStoreProducts}
      onPresentationChange={setPresentation}
      pendingReturnRef={pendingReturnRef}
      presentation={presentation}
      reSignInRef={reSignInRef}
      retryStoreProductsRef={retryStoreProductsRef}
      setCachedStoreProducts={setCachedStoreProducts}
      sheet={sheet}
    />
  );
}

function CloudSubscriptionSheetContent({
  billingAction: { kind, run },
  cachedStoreProducts,
  onPresentationChange,
  pendingReturnRef,
  presentation,
  reSignInRef,
  retryStoreProductsRef,
  setCachedStoreProducts,
  sheet,
}: {
  billingAction: ReturnType<typeof useAsyncAction<BillingAction>>;
  cachedStoreProducts: StoreProducts | undefined;
  onPresentationChange: (presentation: SheetPresentation | undefined) => void;
  pendingReturnRef: RefObject<boolean>;
  presentation: SheetPresentation | undefined;
  reSignInRef: RefObject<ReSignIn | null>;
  retryStoreProductsRef: RefObject<(() => void) | null>;
  setCachedStoreProducts: Dispatch<SetStateAction<StoreProducts | undefined>>;
  sheet: SubscriptionSheetState;
}) {
  const { cloud, state: cloudState } = useCloud();
  const { state: account } = useAccount();
  const { toast } = useToast();
  const { t, i18n } = useTranslation();
  const { isEnterprise, isSignedIn } = account;
  const iosLaunchedSessionRef = useRef(false);
  const [selectedPlanState, setSelectedPlanState] = useState<{
    request: typeof sheet.request;
    id: string;
  }>();

  const accountId = cloudState.account?.account.id;
  const billingState = cloudState.billing;
  const resolution = resolveCloudBillingResolution({
    platform: Platform.OS,
    distributionChannel: cloudState.distributionChannel ?? null,
    billingState,
  });
  const canShowUpgrade = canShowCloudUpgradeEntries({
    platform: Platform.OS,
    distributionChannel: cloudState.distributionChannel ?? null,
    billingState,
  });
  const requestedPlanId =
    selectedPlanState?.request === sheet.request ? selectedPlanState.id : sheet.request?.planId;
  const summary = selectCloudSubscriptionSummary(cloudState, {
    isEnterprise,
    requestedModelId: sheet.request?.modelId,
    selectedPlanId: requestedPlanId,
  });
  const hideUpgradeSheet = !summary.isSubscribed && !canShowUpgrade;

  useEffect(() => {
    if (!sheet.open) return;
    if (isEnterprise || hideUpgradeSheet) {
      closeSubscriptionSheet();
    } else if (isSignedIn) {
      void cloud.refresh('if-stale').catch(() => {});
      void cloud.refreshBillingMethods?.('if-stale').catch(() => {});
    }
  }, [cloud, hideUpgradeSheet, isEnterprise, isSignedIn, sheet.open]);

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
    cloud.createAlipayPurchase,
  );

  const selectedPlan =
    summary.availablePaidPlans.find((plan) => plan.id === requestedPlanId) ??
    summary.featuredAvailablePlan ??
    summary.availablePaidPlans[0];
  function handleAlipayResult(result: AlipayLaunchResult) {
    switch (result.status) {
      case 'paid':
        toast.show({ label: t('cloud.billing.purchaseSuccess'), variant: 'success' });
        break;
      case 'already_active':
        if (getActiveCloudEntitlements(cloud.getState()).length > 0) {
          toast.show({ label: t('cloud.billing.restoredActive'), variant: 'success' });
        } else if (result.reason === 'payment_verification_pending') {
          toast.show({ label: t('cloud.alipay.confirmingTimeout') });
        } else {
          toast.show({ label: t('cloud.billing.restoreFailed'), variant: 'danger' });
        }
        break;
      case 'quote_expired':
        toast.show({ label: t('cloud.alipay.quoteExpired') });
        break;
      case 'alipay_not_installed':
        toast.show({ label: t('cloud.alipay.appUnavailable'), variant: 'danger' });
        break;
      case 'failed':
        toast.show({
          label: t(billingErrorKey(result.code) ?? 'cloud.billing.checkoutFailed'),
          variant: 'danger',
        });
        break;
    }
  }

  const activePlanId = summary.isSubscribed ? summary.activePlan?.id : selectedPlan?.id;
  const alipay = useAlipayCheckout({
    cloud,
    apiOrigin: alipayOrigin,
    accountId,
    planId: activePlanId,
    sheetOpen: sheet.open,
    canStart: canStartAlipay,
    markReturnPending: () => {
      pendingReturnRef.current = true;
    },
    clearReturnPending: () => {
      pendingReturnRef.current = false;
    },
    onResult: handleAlipayResult,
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
  const wasSubscribedOnOpen =
    presentation?.request === sheet.request
      ? presentation.wasSubscribedOnOpen
      : summary.isSubscribed;
  const shouldAutoOpenIosManage = sheet.open && useIosNativeManage && wasSubscribedOnOpen;
  const showSheet = !isEnterprise && isSignedIn && !shouldAutoOpenIosManage && !hideUpgradeSheet;
  useLayoutEffect(() => {
    if (sheet.open && sheet.request) {
      if (presentation?.request !== sheet.request || presentation.isPresented !== showSheet) {
        onPresentationChange({
          request: sheet.request,
          wasSubscribedOnOpen,
          isPresented: showSheet,
        });
      }
    } else if (!showSheet && presentation?.isPresented) {
      onPresentationChange(undefined);
    }
  }, [
    onPresentationChange,
    presentation,
    sheet.open,
    sheet.request,
    showSheet,
    wasSubscribedOnOpen,
  ]);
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
    !shouldAutoOpenIosManage &&
    mappings.length > 0 &&
    isNativeStoreBillingAvailable(Platform.OS)
      ? JSON.stringify([accountId, storeChannel, mappings])
      : undefined;
  const storeProducts =
    cachedStoreProducts?.key === storeProductsKey ? cachedStoreProducts : undefined;
  const [storeProductsRetry, setStoreProductsRetry] = useState(0);
  const retryStoreProducts = useCallback(() => {
    setCachedStoreProducts((cached) =>
      cached && Object.keys(cached.byPlanId).length > 0 ? cached : undefined,
    );
    setStoreProductsRetry((retry) => retry + 1);
  }, [setCachedStoreProducts]);
  useImperativeHandle(
    retryStoreProductsRef,
    () => () => {
      if (storeProducts?.status === 'error') retryStoreProducts();
    },
    [retryStoreProducts, storeProducts?.status],
  );
  const readStoreProducts = useEffectEvent(() => storeProducts);
  const queryStoreProducts = useEffectEvent(async () => {
    const native = getNativeStoreBilling();
    const products = native
      ? await native.getProducts(
          mappings.map(({ product_id, base_plan_id }) => ({
            productId: product_id,
            basePlanId: base_plan_id,
          })),
        )
      : [];
    const matches = mappings.flatMap((mapping) => {
      const product = products.find(
        (item) =>
          item.productId === mapping.product_id &&
          (!mapping.base_plan_id || !item.basePlanId || item.basePlanId === mapping.base_plan_id),
      );
      return product ? [[mapping.plan_id, product] as const] : [];
    });
    return { byPlanId: Object.fromEntries(matches), complete: matches.length === mappings.length };
  });
  useEffect(() => {
    if (!storeProductsKey) return;
    const cached = readStoreProducts();
    if (
      cached?.status === 'ready' &&
      cached.complete &&
      Date.now() - cached.fetchedAt < STORE_PRODUCTS_TTL_MS
    )
      return;

    let cancelled = false;
    void queryStoreProducts().then(
      ({ byPlanId, complete }) => {
        if (!cancelled)
          setCachedStoreProducts({
            key: storeProductsKey,
            status: 'ready',
            byPlanId,
            complete,
            fetchedAt: Date.now(),
          });
      },
      () => {
        if (!cancelled)
          setCachedStoreProducts({
            key: storeProductsKey,
            status: 'error',
            byPlanId: cached?.byPlanId ?? {},
            complete: false,
            fetchedAt: cached?.fetchedAt ?? 0,
          });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [setCachedStoreProducts, storeProductsKey, storeProductsRetry]);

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
    } else if (shouldAutoOpenIosManage && !iosLaunchedSessionRef.current) {
      iosLaunchedSessionRef.current = true;
      void launchIosNativeManage();
    }
  }, [sheet.open, shouldAutoOpenIosManage]);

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
      storeProducts && plan && Object.hasOwn(storeProducts.byPlanId, plan.id)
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
    const alipayView = !summary.isSubscribed ? alipay.view : undefined;
    if (alipayView) {
      const price =
        alipayView.type !== 'loading'
          ? summary.availablePaidPlans.find((item) => item.id === alipayView.selection.planId)
              ?.subscription_price
          : undefined;
      const intervalLabel = price
        ? formatSubscriptionPrice(price, i18n.resolvedLanguage ?? i18n.language, t).intervalLabel
        : undefined;
      const footer =
        alipayView.type === 'quote' ? (
          <AlipayQuoteFooter
            busy={alipay.busy}
            canConfirm={canStartAlipay && !summary.isSubscribed}
            onConfirm={alipay.submit}
            quote={alipayView.quote}
          />
        ) : alipayView.type === 'resume' ? (
          <AlipayResumeFooter
            busy={alipay.busy}
            canConfirm={canStartAlipay && !summary.isSubscribed}
            onConfirm={() => alipay.submit(true)}
          />
        ) : undefined;
      return {
        checkoutPanel: {
          body: (
            <AlipayCheckoutPanel
              intervalLabel={intervalLabel}
              onDismiss={alipay.dismiss}
              view={alipayView}
            />
          ),
          footer,
        },
      };
    }
    const requiresSignIn =
      cloudState.accountIssue === 'reauth_required' ||
      (unavailableReason === 'legacy_session' && cloudState.accountIssue !== 'account_disabled');
    if (requiresSignIn) {
      return {
        ...sharedActions,
        primaryCtaLabel: t('account.login.reSignIn'),
        unavailableNotice: t(
          unavailableReason === 'legacy_session'
            ? 'cloud.billing.legacySession'
            : 'cloud.billing.errorReauthRequired',
        ),
        onPrimaryAction: () => reSignInRef.current?.(sheet.request),
      };
    }

    if (summary.isSubscribed) {
      const effectiveManageUrl = manageUrl ?? webManageUrl;
      return {
        ...sharedActions,
        isPrimaryDisabled: !effectiveManageUrl,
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
    const storeProductQueryFailed =
      isStorePurchase && !storeProduct && storeProducts?.status === 'error';
    const canRetryStoreProducts =
      storeProductQueryFailed && Boolean(plan) && !cloudState.accountIssue && !unavailableReason;
    const loadingStoreProduct = isStorePurchase && Boolean(storeProductsKey) && !storeProducts;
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
      unavailableNotice = t('cloud.accountDisabled');
    } else if (unavailableReason) {
      const errorKey =
        billingState?.phase === 'error' ? billingErrorKey(billingState.code) : undefined;
      unavailableNotice = t(errorKey ?? UNAVAILABLE_NOTICE_KEYS[unavailableReason]);
    } else if (planUnavailable) {
      unavailableNotice = t('cloud.billing.planUnavailable');
    } else if (isStorePurchase && !storeProduct) {
      unavailableNotice = t(
        storeProductQueryFailed
          ? 'cloud.billing.errorServiceUnavailable'
          : loadingStoreProduct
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
      primaryCtaLabel: canRetryStoreProducts ? t('common.retry') : undefined,
      isPrimaryDisabled: isPrimaryDisabled && !canRetryStoreProducts,
      isBillingLoading,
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
      onPrimaryAction: canRetryStoreProducts
        ? retryStoreProducts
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

  return showSheet && (sheet.open || presentation?.isPresented) ? (
    <SubscriptionSheet
      actionProps={resolveActions}
      onClose={closeSheet}
      onClosed={() => {
        if (!getSubscriptionSheetState().open) onPresentationChange(undefined);
      }}
      onSelectPlan={(id) => setSelectedPlanState({ request: sheet.request, id })}
      open={sheet.open}
      request={sheet.request}
      selectedPlanId={selectedPlan?.id}
      summary={summary}
    />
  ) : null;
}
