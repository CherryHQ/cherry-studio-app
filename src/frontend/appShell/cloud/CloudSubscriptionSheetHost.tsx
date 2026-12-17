import { useToast } from '@cherrystudio/ui/components';
import { haptics } from '@cherrystudio/ui/haptics';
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
  useSyncExternalStore,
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
import {
  type CloudDefaultModelSwitch,
  type CloudModule,
  type CloudState,
  getActiveCloudEntitlements,
} from '@/shared/contracts/cloud';

import { getNativeStoreBilling, type StoreProductInfo } from '../../../../modules/store-billing';
import { type AlipayLaunchResult } from './alipayCheckoutController';
import {
  AlipayAwaitingReturnFooter,
  AlipayCheckoutPanel,
  AlipayQuoteFooter,
  AlipayResumeFooter,
} from './AlipayCheckoutPanel';
import {
  type AlipayReturnOutcome,
  type AlipayReturnTracker,
  createAlipayReturnTracker,
} from './alipayReturnTracker';
import {
  canShowCloudUpgradeEntries,
  type CloudBillingResolution,
  type CloudBillingUnavailableReason,
  getPublicAppStorePlanProducts,
  getStoreProductMappings,
  matchPublicAppStoreProducts,
  resolveCloudBillingResolution,
} from './billingChannel';
import {
  type CloudBillingActionResult,
  createCloudBillingCheckoutAdapter,
  refreshCloudBillingAccount,
  storeBillingErrorKey,
} from './billingCheckoutAdapter';
import {
  formatIntroOfferPrice,
  formatStoreBillingPeriod,
  formatSubscriptionPrice,
} from './cloudQuotaFormatting';
import { CloudStoreBillingBridge } from './CloudStoreBillingBridge';
import { publishSubscriptionPage } from './CloudSubscriptionRoute';
import { type CloudPlanSummary, selectCloudSubscriptionSummary } from './cloudSubscriptionSummary';
import { isNativeStoreBillingAvailable } from './storeBillingClient';
import type { SubscriptionSheetActionProps } from './SubscriptionSheet';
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
type PendingExternalReturn = { leftForeground: boolean };
type ReSignIn = (request: SubscriptionSheetRequest | null) => void;

function showAlipayReturnOutcomeFeedback(
  outcome: AlipayReturnOutcome,
  {
    cloud,
    t,
    toast,
  }: {
    cloud: Pick<CloudModule, 'getState'>;
    t: ReturnType<typeof useTranslation>['t'];
    toast: ReturnType<typeof useToast>['toast'];
  },
) {
  switch (outcome.status) {
    case 'paid':
      haptics.success();
      toast.show({ label: t('cloud.billing.purchaseSuccess'), variant: 'success' });
      break;
    case 'already_active':
      if (getActiveCloudEntitlements(cloud.getState()).length > 0) {
        haptics.success();
        toast.show({ label: t('cloud.billing.restoredActive'), variant: 'success' });
      } else {
        toast.show({ label: t('cloud.billing.restoreFailed'), variant: 'danger' });
      }
      break;
    case 'verification_pending':
      toast.show({ label: t('cloud.alipay.confirmingTimeout') });
      break;
    case 'failed':
      toast.show({
        label: t(billingErrorKey(outcome.code) ?? 'cloud.billing.checkoutFailed'),
        variant: 'danger',
      });
      break;
  }
}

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
  const [alipayReturnTracker] = useState(() => createAlipayReturnTracker());
  const pendingExternalReturnRef = useRef<PendingExternalReturn | null>(null);
  const reSignInRef = useRef<ReSignIn>(null);
  const retryStoreProductsRef = useRef<() => void>(null);
  const loginReturnRequestRef = useRef<SubscriptionSheetRequest | null>(null);
  return (
    <>
      <CloudSubscriptionLoginReturnObserver
        loginReturnRequestRef={loginReturnRequestRef}
        reSignInRef={reSignInRef}
      />
      <CloudSubscriptionBillingBridgeHost
        alipayReturnTracker={alipayReturnTracker}
        pendingExternalReturnRef={pendingExternalReturnRef}
        retryStoreProductsRef={retryStoreProductsRef}
      />
      <CloudSubscriptionSheetPresentation
        alipayReturnTracker={alipayReturnTracker}
        loginReturnRequestRef={loginReturnRequestRef}
        pendingExternalReturnRef={pendingExternalReturnRef}
        reSignInRef={reSignInRef}
        retryStoreProductsRef={retryStoreProductsRef}
      />
    </>
  );
}

function canResumeNativeAlipayOrders({
  platform,
  cloudState,
  resolution,
  supportsAlipay,
  alipayOrigin,
  accountId,
  cloud,
}: {
  platform: string;
  cloudState: CloudState;
  resolution: CloudBillingResolution;
  supportsAlipay: boolean;
  alipayOrigin?: string;
  accountId?: string;
  cloud: Pick<CloudModule, 'getAlipayPurchase'>;
}): boolean {
  const billingState = cloudState.billing;
  const hasReportedAlipayApp =
    billingState?.phase === 'ready' &&
    billingState.data.payment_methods.some((item) => item.method === 'alipay_app');
  return Boolean(
    platform === 'android' &&
    supportsAlipay &&
    alipayOrigin &&
    accountId &&
    !resolution.storeChannel &&
    resolution.region === 'cn' &&
    resolution.unavailableReason !== 'invalid_channel' &&
    resolution.unavailableReason !== 'legacy_session' &&
    hasReportedAlipayApp &&
    !cloudState.accountIssue &&
    cloud.getAlipayPurchase,
  );
}

function CloudSubscriptionLoginReturnObserver({
  loginReturnRequestRef,
  reSignInRef,
}: {
  loginReturnRequestRef: RefObject<SubscriptionSheetRequest | null>;
  reSignInRef: RefObject<ReSignIn | null>;
}) {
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
  const subscriptionOrigin = useRef({ href: '/settings', enteredPage: false });
  useLayoutEffect(() => {
    if (!sheet.open) subscriptionOrigin.current.enteredPage = false;
    if (pathname === '/subscription') {
      subscriptionOrigin.current.enteredPage = sheet.open;
    } else if (!subscriptionOrigin.current.enteredPage && !isAccountRoute(pathname)) {
      subscriptionOrigin.current.href = returnTo;
    }
  }, [pathname, returnTo, sheet.open]);
  const { isEnterprise, isSignedIn, needsSignIn } = account;
  const isRestoring = account.isRestoringSession || account.isRestoringCommunitySession;
  const sawAccountRoute = useRef(false);
  const isSubscribed = getActiveCloudEntitlements(cloudState).length > 0;
  const resolution = resolveCloudBillingResolution({
    platform: Platform.OS,
    distributionChannel: cloudState.distributionChannel ?? null,
    billingState: cloudState.billing,
  });
  const supportsAlipay =
    resolution.distributionChannel === 'production-apk' ||
    resolution.distributionChannel === 'production-domestic-stores';
  const alipayOrigin =
    supportsAlipay && isSignedIn && !isEnterprise ? cloudState.apiOrigin : undefined;
  const hasResumablePendingOrder =
    canResumeNativeAlipayOrders({
      platform: Platform.OS,
      cloudState,
      resolution,
      supportsAlipay,
      alipayOrigin,
      accountId: cloudState.account?.account.id,
      cloud,
    }) &&
    Boolean(
      cloudState.plans?.available_plans.some(
        (plan) => !plan.is_free && Boolean(plan.pending_purchase_id),
      ),
    );
  const hideUpgradeSheet =
    !isSubscribed &&
    !hasResumablePendingOrder &&
    !canShowCloudUpgradeEntries({
      platform: Platform.OS,
      distributionChannel: cloudState.distributionChannel ?? null,
      billingState: cloudState.billing,
    });

  useImperativeHandle(
    reSignInRef,
    () => (request) => {
      const origin = pathname === '/subscription' ? subscriptionOrigin.current.href : returnTo;
      const destination = request ? rememberSubscriptionLoginReturn(origin, request) : origin;
      const href = accountSignInHref(destination, { purpose: 'sign-in', cancelTo: origin });
      if (pathname === '/subscription') router.replace(href);
      else {
        closeSubscriptionSheet();
        router.push(href);
      }
    },
    [pathname, returnTo, router],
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
      return;
    }
    sawAccountRoute.current = false;
    if (!matchesReturn || needsSignIn || cloudState.accountIssue || cloudState.phase !== 'ready')
      return;
    const request = consumeSubscriptionLoginReturn(pathname, returnToken);
    router.setParams?.({ subscriptionReturn: undefined });
    if (!request) return;
    if (isSubscribed && (request.source === 'settings' || request.source === 'sidebar')) {
      router.push('/settings/usage');
    } else {
      openSubscriptionSheet(request);
      loginReturnRequestRef.current = getSubscriptionSheetState().request;
    }
  }, [
    cloudState.accountIssue,
    cloudState.phase,
    hideUpgradeSheet,
    isEnterprise,
    isRestoring,
    isSignedIn,
    loginReturnRequestRef,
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
  alipayReturnTracker,
  pendingExternalReturnRef,
  retryStoreProductsRef,
}: {
  alipayReturnTracker: AlipayReturnTracker;
  pendingExternalReturnRef: RefObject<PendingExternalReturn | null>;
  retryStoreProductsRef: RefObject<(() => void) | null>;
}) {
  const { cloud, state } = useCloud();
  const { state: account } = useAccount();
  const { toast } = useToast();
  const { t } = useTranslation();
  const onDefaultModelSwitch = useEffectEvent(({ modelName }: CloudDefaultModelSwitch) => {
    toast.show({ label: t('cloud.subscription.defaultModelSwitched', { model: modelName }) });
  });
  useEffect(
    () => cloud.subscribeDefaultModelSwitch?.((model) => onDefaultModelSwitch(model)),
    [cloud],
  );
  const { isEnterprise, isSignedIn } = account;
  const accountId = state.account?.account.id;
  const { distributionChannel, storeChannel } = resolveCloudBillingResolution({
    platform: Platform.OS,
    distributionChannel: state.distributionChannel ?? null,
    billingState: state.billing,
  });
  const foregroundContext = useRef({
    accountId,
    cloud,
    distributionChannel,
    isEnterprise,
    isSignedIn,
    t,
    toast,
  });
  useLayoutEffect(() => {
    foregroundContext.current = {
      accountId,
      cloud,
      distributionChannel,
      isEnterprise,
      isSignedIn,
      t,
      toast,
    };
    if (isEnterprise || !isSignedIn) pendingExternalReturnRef.current = null;
    alipayReturnTracker.clearForScopeChange(
      state.apiOrigin,
      accountId,
      isSignedIn && !isEnterprise,
    );
  }, [
    accountId,
    alipayReturnTracker,
    cloud,
    distributionChannel,
    isEnterprise,
    isSignedIn,
    pendingExternalReturnRef,
    state.apiOrigin,
    t,
    toast,
  ]);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (appState) => {
      if (appState !== 'active') {
        if (pendingExternalReturnRef.current)
          pendingExternalReturnRef.current.leftForeground = true;
        alipayReturnTracker.markLeftForeground();
        return;
      }
      const current = foregroundContext.current;
      if (current.isEnterprise) return;
      const { open } = getSubscriptionSheetState();
      if (!current.isSignedIn) {
        if (open) retryStoreProductsRef.current?.();
        return;
      }
      const tracked = alipayReturnTracker.getSnapshot();
      if (tracked?.leftForeground && tracked.accountId === current.accountId) {
        alipayReturnTracker.checkNow({
          cloud: current.cloud,
          onOutcome: (outcome) => {
            const latest = foregroundContext.current;
            showAlipayReturnOutcomeFeedback(outcome, {
              cloud: latest.cloud,
              t: latest.t,
              toast: latest.toast,
            });
          },
        });
      } else if (pendingExternalReturnRef.current?.leftForeground) {
        pendingExternalReturnRef.current = null;
        void refreshCloudBillingAccount(current.cloud).catch(() => {});
      } else if (open || current.distributionChannel === 'production-google-play') {
        void current.cloud.refreshBillingMethods?.('if-stale').catch(() => {});
      }
      if (open) retryStoreProductsRef.current?.();
    });
    return () => {
      subscription.remove();
      alipayReturnTracker.cancelActiveCheck();
    };
  }, [alipayReturnTracker, pendingExternalReturnRef, retryStoreProductsRef]);

  return (
    <CloudStoreBillingBridge
      accountId={accountId}
      isEnterprise={isEnterprise}
      isSignedIn={isSignedIn}
      storeChannel={storeChannel}
    />
  );
}

function CloudSubscriptionSheetPresentation({
  alipayReturnTracker,
  loginReturnRequestRef,
  pendingExternalReturnRef,
  reSignInRef,
  retryStoreProductsRef,
}: {
  alipayReturnTracker: AlipayReturnTracker;
  loginReturnRequestRef: RefObject<SubscriptionSheetRequest | null>;
  pendingExternalReturnRef: RefObject<PendingExternalReturn | null>;
  reSignInRef: RefObject<ReSignIn | null>;
  retryStoreProductsRef: RefObject<(() => void) | null>;
}) {
  const sheet = useSubscriptionSheetState();
  const [cachedStoreProducts, setCachedStoreProducts] = useState<StoreProducts>();
  // Store actions can finish and report feedback after the sheet is dismissed.
  const billingAction = useAsyncAction<BillingAction>({ mode: 'drop' });

  if (!sheet.open) return null;
  return (
    <CloudSubscriptionSheetContent
      alipayReturnTracker={alipayReturnTracker}
      billingAction={billingAction}
      cachedStoreProducts={cachedStoreProducts}
      loginReturnRequestRef={loginReturnRequestRef}
      pendingExternalReturnRef={pendingExternalReturnRef}
      reSignInRef={reSignInRef}
      retryStoreProductsRef={retryStoreProductsRef}
      setCachedStoreProducts={setCachedStoreProducts}
      sheet={sheet}
    />
  );
}

function CloudSubscriptionSheetContent({
  alipayReturnTracker,
  loginReturnRequestRef,
  billingAction: { kind, run },
  cachedStoreProducts,
  pendingExternalReturnRef,
  reSignInRef,
  retryStoreProductsRef,
  setCachedStoreProducts,
  sheet,
}: {
  alipayReturnTracker: AlipayReturnTracker;
  billingAction: ReturnType<typeof useAsyncAction<BillingAction>>;
  cachedStoreProducts: StoreProducts | undefined;
  loginReturnRequestRef: RefObject<SubscriptionSheetRequest | null>;
  pendingExternalReturnRef: RefObject<PendingExternalReturn | null>;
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
  const handledRequest = useRef<SubscriptionSheetRequest | null>(null);
  const router = useRouter();
  const pathname = usePathname();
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
  const canResumeAlipay = canResumeNativeAlipayOrders({
    platform: Platform.OS,
    cloudState,
    resolution,
    supportsAlipay,
    alipayOrigin,
    accountId,
    cloud,
  });
  const hasResumablePendingOrder =
    canResumeAlipay && summary.availablePaidPlans.some((plan) => Boolean(plan.pending_purchase_id));

  const canCheckAlipayReturn = Boolean(
    alipayOrigin &&
    accountId &&
    !cloudState.accountIssue &&
    (cloud.checkAlipayPurchase || cloud.getAlipayPurchase),
  );
  const trackedReturn = useSyncExternalStore(
    alipayReturnTracker.subscribe,
    alipayReturnTracker.getSnapshot,
    alipayReturnTracker.getSnapshot,
  );
  const activeTrackedReturn =
    !summary.isSubscribed &&
    trackedReturn &&
    trackedReturn.panelVisible &&
    trackedReturn.apiOrigin === alipayOrigin &&
    trackedReturn.accountId === accountId
      ? trackedReturn
      : undefined;

  const selectedPlan =
    summary.availablePaidPlans.find((plan) => plan.id === requestedPlanId) ??
    summary.featuredAvailablePlan ??
    summary.availablePaidPlans[0];
  function handleAlipayResult(result: AlipayLaunchResult) {
    switch (result.status) {
      case 'paid':
        haptics.success();
        toast.show({ label: t('cloud.billing.purchaseSuccess'), variant: 'success' });
        if (getActiveCloudEntitlements(cloud.getState()).length === 0) {
          void refreshCloudBillingAccount(cloud).catch(() => {});
        }
        break;
      case 'already_active':
        if (getActiveCloudEntitlements(cloud.getState()).length > 0) {
          haptics.success();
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

  const alipay = useAlipayCheckout({
    cloud,
    apiOrigin: alipayOrigin,
    accountId,
    planId: selectedPlan?.id,
    sheetOpen: sheet.open,
    canStart: canStartAlipay,
    canResume: canResumeAlipay,
    markReturnPending: (purchase, selection) => {
      if (!alipayOrigin || !accountId) return undefined;
      return alipayReturnTracker.markLaunched({
        apiOrigin: alipayOrigin,
        accountId,
        planId: selection.planId,
        planTitle: selection.planTitle,
        purchase,
      });
    },
    clearReturnPending: (token) => alipayReturnTracker.clearLaunch(token),
    onResult: handleAlipayResult,
  });
  const mappings = storeChannel ? getStoreProductMappings(billingState, storeChannel) : [];
  const guestAppStorePlans =
    !isSignedIn && storeChannel === 'app_store'
      ? getPublicAppStorePlanProducts(summary.availablePaidPlans)
      : [];
  const nativeStore = getNativeStoreBilling();
  const webManageUrl =
    supportsAlipay &&
    !storeChannel &&
    alipayOrigin &&
    resolution.unavailableReason !== 'invalid_channel'
      ? `${alipayOrigin}/account`
      : undefined;
  const effectiveManageUrl = resolution.manageUrl ?? webManageUrl;
  const requiresSignIn =
    cloudState.accountIssue === 'reauth_required' ||
    (resolution.unavailableReason === 'legacy_session' &&
      cloudState.accountIssue !== 'account_disabled');
  const hideUpgradeSheet =
    !summary.isSubscribed &&
    !canShowUpgrade &&
    !activeTrackedReturn &&
    !requiresSignIn &&
    !hasResumablePendingOrder;

  useEffect(() => {
    if (!sheet.open) return;
    if (isEnterprise || hideUpgradeSheet) {
      closeSubscriptionSheet();
    } else {
      void cloud.refresh('if-stale').catch(() => {});
      if (isSignedIn) void cloud.refreshBillingMethods?.('if-stale').catch(() => {});
    }
  }, [cloud, hideUpgradeSheet, isEnterprise, isSignedIn, sheet.open]);

  const useIosNativeManage = Boolean(
    Platform.OS === 'ios' && storeChannel === 'app_store' && nativeStore?.showManageSubscriptions,
  );
  const canAutoOpenManage = Boolean(
    isSignedIn &&
    !isEnterprise &&
    !cloudState.accountIssue &&
    !requiresSignIn &&
    summary.isSubscribed &&
    (useIosNativeManage || effectiveManageUrl),
  );
  const canPresent = !isEnterprise && !hideUpgradeSheet;
  const hasSecondaryWebCheckoutMethod =
    secondaryMethods.includes('alipay_web') || secondaryMethods.includes('stripe_web');
  const canQueryStoreProducts =
    sheet.open &&
    !isEnterprise &&
    pathname === '/subscription' &&
    isNativeStoreBillingAvailable(Platform.OS);
  const storeProductsKey = !canQueryStoreProducts
    ? undefined
    : isSignedIn && accountId && storeChannel && mappings.length > 0
      ? JSON.stringify([accountId, storeChannel, mappings])
      : !isSignedIn && storeChannel === 'app_store' && guestAppStorePlans.length > 0
        ? JSON.stringify(['guest', 'app_store', guestAppStorePlans])
        : undefined;
  const storeProducts =
    cachedStoreProducts?.key === storeProductsKey ? cachedStoreProducts : undefined;
  const [storeProductsRetry, setStoreProductsRetry] = useState(0);
  const [settledStoreQuery, setSettledStoreQuery] = useState<{ key: string; retry: number }>();
  const isStoreQuerySettled =
    settledStoreQuery?.key === storeProductsKey && settledStoreQuery?.retry === storeProductsRetry;
  const retryStoreProducts = useCallback(() => {
    setCachedStoreProducts((cached) =>
      cached && Object.keys(cached.byPlanId).length > 0 ? cached : undefined,
    );
    setStoreProductsRetry((retry) => retry + 1);
  }, [setCachedStoreProducts]);
  useImperativeHandle(
    retryStoreProductsRef,
    () => () => {
      if (
        isStoreQuerySettled &&
        (storeProducts?.status === 'error' ||
          (!isSignedIn &&
            storeChannel === 'app_store' &&
            storeProducts?.status === 'ready' &&
            !storeProducts.complete))
      ) {
        retryStoreProducts();
      }
    },
    [
      isSignedIn,
      isStoreQuerySettled,
      retryStoreProducts,
      storeChannel,
      storeProducts?.complete,
      storeProducts?.status,
    ],
  );
  const readStoreProducts = useEffectEvent(() => ({
    cached: storeProducts,
    isFresh:
      storeProducts?.status === 'ready' &&
      storeProducts.complete &&
      Date.now() - storeProducts.fetchedAt < STORE_PRODUCTS_TTL_MS,
  }));
  const queryStoreProducts = useEffectEvent(async () => {
    const native = getNativeStoreBilling();
    if (!isSignedIn && storeChannel === 'app_store') {
      const productIds = [...new Set(guestAppStorePlans.flatMap(({ product_ids }) => product_ids))];
      const products = native
        ? await native.getProducts(productIds.map((productId) => ({ productId })))
        : [];
      return matchPublicAppStoreProducts(guestAppStorePlans, products);
    }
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
    const { cached, isFresh } = readStoreProducts();
    if (isFresh) return;

    const queryKey = storeProductsKey;
    const queryRetry = storeProductsRetry;
    let cancelled = false;
    void queryStoreProducts().then(
      ({ byPlanId, complete }) => {
        if (cancelled) return;
        setSettledStoreQuery({ key: queryKey, retry: queryRetry });
        setCachedStoreProducts({
          key: queryKey,
          status: 'ready',
          byPlanId,
          complete,
          fetchedAt: Date.now(),
        });
      },
      () => {
        if (cancelled) return;
        setSettledStoreQuery({ key: queryKey, retry: queryRetry });
        setCachedStoreProducts({
          key: queryKey,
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

  const presentRequest = useEffectEvent(async (request: SubscriptionSheetRequest) => {
    // Make the management decision once per request. A purchase confirmed on the
    // page updates the active plan in place.
    if (handledRequest.current === request || getSubscriptionSheetState().request !== request)
      return;
    handledRequest.current = request;
    const returnedFromSignIn = loginReturnRequestRef.current === request;
    if (returnedFromSignIn) loginReturnRequestRef.current = null;
    if (canAutoOpenManage && !returnedFromSignIn) {
      await runBillingAction('submitting', () =>
        createCheckoutAdapter().openManageSubscription({
          manageUrl: effectiveManageUrl,
          storeChannel,
        }),
      );
      if (getSubscriptionSheetState().request === request) closeSubscriptionSheet();
    } else if (pathname !== '/subscription') {
      router.push('/subscription');
    }
  });
  useEffect(() => {
    if (canPresent && sheet.request) void presentRequest(sheet.request);
  }, [canPresent, sheet.request]);

  function createCheckoutAdapter() {
    return createCloudBillingCheckoutAdapter({
      cloud,
      markReturnPending: () => {
        pendingExternalReturnRef.current = { leftForeground: false };
      },
      clearReturnPending: () => {
        pendingExternalReturnRef.current = null;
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
        haptics.success();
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

  function beginAlipay(plan?: CloudPlanSummary, pendingPurchaseId?: string) {
    if (!plan || kind) return;
    alipayReturnTracker.clearIdlePanel();
    alipay.begin({
      planId: plan.id,
      planTitle: plan.display_name,
      ...(pendingPurchaseId ? { pendingPurchaseId } : {}),
    });
  }

  function dismissAlipayPanel() {
    alipay.dismiss();
    alipayReturnTracker.hidePanel();
  }

  function checkTrackedAlipayReturn() {
    alipayReturnTracker.checkNow({
      cloud,
      onOutcome: (outcome) => showAlipayReturnOutcomeFeedback(outcome, { cloud, t, toast }),
    });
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
      region: resolution.region,
      storeChannel,
      isPrimaryBusy: kind === 'submitting',
      isRestoreBusy: kind === 'restoring',
      priceOverrideLabel: formattedStorePrice?.combinedLabel,
    };
    if (!isSignedIn) {
      const planHasGuestStoreProducts = Boolean(
        plan && guestAppStorePlans.some((entry) => entry.plan_id === plan.id),
      );
      const isGuestStoreLoading =
        storeChannel === 'app_store' &&
        planHasGuestStoreProducts &&
        Boolean(storeProductsKey) &&
        !storeProduct &&
        !isStoreQuerySettled;
      const isGuestLoading =
        (cloudState.guestCatalog === 'loading' && summary.availablePaidPlans.length === 0) ||
        isGuestStoreLoading;
      return {
        ...sharedActions,
        allowPlanPriceFallback: storeChannel !== 'app_store',
        isBillingLoading: isGuestLoading,
        isPrimaryDisabled: isGuestLoading,
        legalFootnote: storeChannel ? t('cloud.billing.managePlatformNote') : undefined,
        storeDescription: storeChannel === 'app_store' ? storeProduct?.description : undefined,
        onPrimaryAction: () =>
          reSignInRef.current?.(sheet.request ? { ...sheet.request, agreed: true } : null),
        onRestore: supportsRestore ? () => reSignInRef.current?.(sheet.request) : undefined,
      };
    }
    if (requiresSignIn) {
      return {
        ...sharedActions,
        requiresSignIn,
        primaryCtaLabel: t('account.login.reSignIn'),
        unavailableNotice: t(
          unavailableReason === 'legacy_session'
            ? 'cloud.billing.legacySession'
            : 'cloud.billing.errorReauthRequired',
        ),
        onPrimaryAction: () => reSignInRef.current?.(sheet.request),
      };
    }

    const awaitingReturnView = activeTrackedReturn
      ? {
          type: 'awaiting_return' as const,
          purchase: activeTrackedReturn.purchase,
          selection: {
            planId: activeTrackedReturn.planId,
            planTitle: activeTrackedReturn.planTitle,
          },
          phase: activeTrackedReturn.phase,
        }
      : undefined;
    const alipayView = !summary.isSubscribed
      ? activeTrackedReturn?.phase === 'checking'
        ? awaitingReturnView
        : (alipay.view ?? awaitingReturnView)
      : undefined;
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
            canConfirm={(canStartAlipay || canResumeAlipay) && !summary.isSubscribed}
            onConfirm={() => alipay.submit(true)}
          />
        ) : alipayView.type === 'awaiting_return' && activeTrackedReturn ? (
          <AlipayAwaitingReturnFooter
            busy={activeTrackedReturn.phase === 'checking' || alipay.busy}
            canConfirm={canCheckAlipayReturn && !summary.isSubscribed}
            onCheckStatus={checkTrackedAlipayReturn}
            onReopenAlipay={
              canStartAlipay &&
              !activeTrackedReturn.verificationPending &&
              activeTrackedReturn.purchase.status === 'awaiting_payment'
                ? () =>
                    alipay.reopen({
                      purchase: activeTrackedReturn.purchase,
                      selection: alipayView.selection,
                    })
                : undefined
            }
          />
        ) : undefined;
      return {
        checkoutPanel: {
          body: (
            <AlipayCheckoutPanel
              intervalLabel={intervalLabel}
              onDismiss={dismissAlipayPanel}
              view={alipayView}
            />
          ),
          footer,
        },
      };
    }

    if (summary.isSubscribed) {
      return {
        ...sharedActions,
        isPrimaryDisabled: !useIosNativeManage && !effectiveManageUrl,
        legalFootnote: manageUrl
          ? t('cloud.billing.managePlatformNote')
          : webManageUrl
            ? t('cloud.billing.manageWebNote')
            : undefined,
        onPrimaryAction:
          useIosNativeManage || effectiveManageUrl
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

    const isAndroidCnAlipayCheckout =
      Platform.OS === 'android' &&
      supportsAlipay &&
      !storeChannel &&
      resolution.region === 'cn' &&
      (primaryMethod === 'alipay_app' || primaryMethod === 'alipay_web');
    const canResumeNativeOrder = Boolean(
      canResumeAlipay && primaryMethod !== 'alipay_web' && plan?.pending_purchase_id,
    );
    const canResumeWebOrder = Boolean(
      isAndroidCnAlipayCheckout &&
      primaryMethod === 'alipay_web' &&
      !cloudState.accountIssue &&
      plan?.pending_purchase_id,
    );
    const pendingPurchaseId =
      canResumeNativeOrder || canResumeWebOrder ? plan?.pending_purchase_id : undefined;
    const hasPendingPurchase = Boolean(pendingPurchaseId);
    const planUnavailable =
      primarySurface === 'web' && plan?.purchase_available === false && !canResumeWebOrder;
    const introOffer =
      isAndroidCnAlipayCheckout &&
      !cloudState.accountIssue &&
      !hasPendingPurchase &&
      plan?.purchase_available !== false
        ? plan?.intro_offer
        : undefined;
    const formattedIntroOffer = introOffer
      ? formatIntroOfferPrice(introOffer, i18n.resolvedLanguage ?? i18n.language, t)
      : undefined;
    const isStorePurchase = Boolean(storeChannel && primaryMethod === storeChannel);
    const storeProductQueryFailed =
      isStorePurchase && !storeProduct && storeProducts?.status === 'error';
    const canRetryStoreProducts =
      storeProductQueryFailed && Boolean(plan) && !cloudState.accountIssue && !unavailableReason;
    const loadingStoreProduct = isStorePurchase && Boolean(storeProductsKey) && !storeProducts;
    const isBillingLoading = unavailableReason === 'loading' || loadingStoreProduct;
    const isPrimaryDisabled =
      Boolean(cloudState.accountIssue) ||
      !plan ||
      (!canResumeNativeOrder &&
        (!resolution.canPurchase ||
          planUnavailable ||
          (primaryMethod === 'alipay_app' && !canStartAlipay) ||
          (isStorePurchase && !storeProduct)));
    let unavailableNotice: string | undefined;
    if (cloudState.accountIssue === 'account_disabled') {
      unavailableNotice = t('cloud.accountDisabled');
    } else if (unavailableReason && !canResumeNativeOrder) {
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
      !canResumeNativeOrder &&
      primarySurface === 'native' &&
      hasSecondaryWebCheckoutMethod &&
      !cloudState.accountIssue &&
      cloud.createWebCheckout &&
      plan &&
      plan.purchase_available !== false
        ? plan.id
        : undefined;
    const canResumePendingOrder = hasPendingPurchase && !isPrimaryDisabled;
    const primaryCtaLabel = canRetryStoreProducts
      ? t('common.retry')
      : canResumePendingOrder
        ? t('cloud.alipay.resumeOrder')
        : !isBillingLoading && formattedIntroOffer
          ? formattedIntroOffer.primaryCtaLabel
          : undefined;
    const legalFootnote = storeChannel
      ? t('cloud.billing.managePlatformNote')
      : canResumePendingOrder
        ? t(canResumeWebOrder ? 'cloud.alipay.resumeWebNotice' : 'cloud.alipay.resumeNotice')
        : !isBillingLoading && formattedIntroOffer
          ? formattedIntroOffer.renewalFootnote
          : undefined;
    return {
      ...sharedActions,
      canRetryStoreProducts,
      canResumePendingOrder,
      offerBadge: !isBillingLoading ? formattedIntroOffer?.badgeLabel : undefined,
      primaryCtaLabel,
      isPrimaryDisabled: isPrimaryDisabled && !canRetryStoreProducts,
      isBillingLoading,
      unavailableNotice,
      legalFootnote,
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
          : canResumeNativeOrder
            ? (selectedPlan) => beginAlipay(selectedPlan, pendingPurchaseId)
            : primaryMethod === 'alipay_app'
              ? (selectedPlan) => beginAlipay(selectedPlan)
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

  const publishPage = useEffectEvent(() => {
    const { request } = sheet;
    publishSubscriptionPage(
      canPresent && request && pathname === '/subscription'
        ? {
            actionProps: resolveActions(summary.isSubscribed ? summary.activePlan : selectedPlan),
            onSelectPlan: (id) => setSelectedPlanState({ request, id }),
            request,
            selectedPlanId: selectedPlan?.id,
            summary,
          }
        : undefined,
    );
  });
  useLayoutEffect(() => {
    publishPage();
  });
  useLayoutEffect(() => () => publishSubscriptionPage(undefined), []);
  useLayoutEffect(
    () => () => alipayReturnTracker.hidePanel({ keepPending: true }),
    [alipayReturnTracker, sheet.request],
  );

  return null;
}
