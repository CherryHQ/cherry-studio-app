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
import { isNativeStoreBillingAvailable, isNativeWechatPayAvailable } from './storeBillingClient';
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
import { useWechatCheckout } from './useWechatCheckout';
import type { WechatLaunchResult } from './wechatCheckoutController';
import {
  WechatAwaitingReturnFooter,
  WechatCheckoutPanel,
  WechatQuoteFooter,
  WechatResumeFooter,
} from './WechatCheckoutPanel';
import {
  createWechatReturnTracker,
  type WechatReturnOutcome,
  type WechatReturnTracker,
} from './wechatReturnTracker';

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

function showWechatReturnOutcomeFeedback(
  outcome: WechatReturnOutcome,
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
      toast.show({ label: t('cloud.wechat.confirmingTimeout') });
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
    case 'WECHAT_LAUNCH_FAILED':
    case 'WECHAT_SDK_UNAVAILABLE':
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
    case 'WECHAT_QUOTE_EXPIRED':
      return 'cloud.wechat.quoteExpired';
    case 'WECHAT_CONTACT_REQUIRED':
      return 'cloud.wechat.contactRequired';
    case 'WECHAT_AGREEMENT_UNAVAILABLE':
      return 'cloud.wechat.agreementsUnavailable';
    case 'WECHAT_PLAN_NOT_PURCHASABLE':
      return 'cloud.wechat.planUnavailable';
    case 'WECHAT_PURCHASE_CONFLICT':
    case 'WECHAT_PURCHASE_NOT_CANCELLABLE':
    case 'WECHAT_PURCHASE_NOT_REFRESHABLE':
    case 'WECHAT_PURCHASE_CHANNEL_MISMATCH':
      return 'cloud.wechat.pendingOrderConflict';
    case 'WECHAT_ACQUISITION_PAUSED':
    case 'WECHAT_CHANNEL_NOT_READY':
    case 'WECHAT_CHECKOUT_UNAVAILABLE':
      return 'cloud.wechat.checkoutUnavailable';
    default:
      return storeBillingErrorKey(code);
  }
}

export function CloudSubscriptionSheetHost() {
  const [alipayReturnTracker] = useState(() => createAlipayReturnTracker());
  const [wechatReturnTracker] = useState(() => createWechatReturnTracker());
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
        wechatReturnTracker={wechatReturnTracker}
      />
      <CloudSubscriptionSheetPresentation
        alipayReturnTracker={alipayReturnTracker}
        loginReturnRequestRef={loginReturnRequestRef}
        pendingExternalReturnRef={pendingExternalReturnRef}
        reSignInRef={reSignInRef}
        retryStoreProductsRef={retryStoreProductsRef}
        wechatReturnTracker={wechatReturnTracker}
      />
    </>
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
  wechatReturnTracker,
}: {
  alipayReturnTracker: AlipayReturnTracker;
  pendingExternalReturnRef: RefObject<PendingExternalReturn | null>;
  retryStoreProductsRef: RefObject<(() => void) | null>;
  wechatReturnTracker: WechatReturnTracker;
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
    wechatReturnTracker.clearForScopeChange(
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
    wechatReturnTracker,
  ]);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (appState) => {
      if (appState !== 'active') {
        if (pendingExternalReturnRef.current)
          pendingExternalReturnRef.current.leftForeground = true;
        alipayReturnTracker.markLeftForeground();
        wechatReturnTracker.markLeftForeground();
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
      const trackedWechat = wechatReturnTracker.getSnapshot();
      const checkedAlipayReturn = Boolean(
        tracked?.leftForeground && tracked.accountId === current.accountId,
      );
      if (checkedAlipayReturn) {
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
      }
      const checkedWechatReturn = Boolean(
        trackedWechat?.leftForeground && trackedWechat.accountId === current.accountId,
      );
      if (checkedWechatReturn) {
        wechatReturnTracker.checkNow({
          cloud: current.cloud,
          onOutcome: (outcome) => {
            const latest = foregroundContext.current;
            showWechatReturnOutcomeFeedback(outcome, {
              cloud: latest.cloud,
              t: latest.t,
              toast: latest.toast,
            });
          },
        });
      }
      const hadExternalReturn = Boolean(pendingExternalReturnRef.current?.leftForeground);
      if (hadExternalReturn) {
        pendingExternalReturnRef.current = null;
        void refreshCloudBillingAccount(current.cloud).catch(() => {});
      }
      if (
        !checkedAlipayReturn &&
        !checkedWechatReturn &&
        !hadExternalReturn &&
        (open || current.distributionChannel === 'production-google-play')
      ) {
        void current.cloud.refreshBillingMethods?.('if-stale').catch(() => {});
      }
      if (open) retryStoreProductsRef.current?.();
    });
    return () => {
      subscription.remove();
      alipayReturnTracker.cancelActiveCheck();
      wechatReturnTracker.cancelActiveCheck();
    };
  }, [alipayReturnTracker, pendingExternalReturnRef, retryStoreProductsRef, wechatReturnTracker]);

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
  wechatReturnTracker,
}: {
  alipayReturnTracker: AlipayReturnTracker;
  loginReturnRequestRef: RefObject<SubscriptionSheetRequest | null>;
  pendingExternalReturnRef: RefObject<PendingExternalReturn | null>;
  reSignInRef: RefObject<ReSignIn | null>;
  retryStoreProductsRef: RefObject<(() => void) | null>;
  wechatReturnTracker: WechatReturnTracker;
}) {
  const sheet = useSubscriptionSheetState();
  const [cachedStoreProducts, setCachedStoreProducts] = useState<StoreProducts>();
  const [inFlightAlipayLaunch, setInFlightAlipayLaunch] = useState<{
    token: unknown;
    planId: string;
  }>();
  // Store actions can finish and report feedback after the sheet is dismissed.
  const billingAction = useAsyncAction<BillingAction>({ mode: 'drop' });

  if (!sheet.open && !inFlightAlipayLaunch) return null;
  return (
    <CloudSubscriptionSheetContent
      alipayReturnTracker={alipayReturnTracker}
      billingAction={billingAction}
      cachedStoreProducts={cachedStoreProducts}
      inFlightAlipayLaunch={inFlightAlipayLaunch}
      loginReturnRequestRef={loginReturnRequestRef}
      pendingExternalReturnRef={pendingExternalReturnRef}
      reSignInRef={reSignInRef}
      retryStoreProductsRef={retryStoreProductsRef}
      setCachedStoreProducts={setCachedStoreProducts}
      setInFlightAlipayLaunch={setInFlightAlipayLaunch}
      sheet={sheet}
      wechatReturnTracker={wechatReturnTracker}
    />
  );
}

function CloudSubscriptionSheetContent({
  alipayReturnTracker,
  inFlightAlipayLaunch,
  loginReturnRequestRef,
  billingAction: { kind, run },
  cachedStoreProducts,
  pendingExternalReturnRef,
  reSignInRef,
  retryStoreProductsRef,
  setCachedStoreProducts,
  setInFlightAlipayLaunch,
  sheet,
  wechatReturnTracker,
}: {
  alipayReturnTracker: AlipayReturnTracker;
  billingAction: ReturnType<typeof useAsyncAction<BillingAction>>;
  cachedStoreProducts: StoreProducts | undefined;
  inFlightAlipayLaunch: { token: unknown; planId: string } | undefined;
  loginReturnRequestRef: RefObject<SubscriptionSheetRequest | null>;
  pendingExternalReturnRef: RefObject<PendingExternalReturn | null>;
  reSignInRef: RefObject<ReSignIn | null>;
  retryStoreProductsRef: RefObject<(() => void) | null>;
  setCachedStoreProducts: Dispatch<SetStateAction<StoreProducts | undefined>>;
  setInFlightAlipayLaunch: Dispatch<SetStateAction<{ token: unknown; planId: string } | undefined>>;
  sheet: SubscriptionSheetState;
  wechatReturnTracker: WechatReturnTracker;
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
  const [selectedDomesticMethodState, setSelectedDomesticMethodState] = useState<{
    request: typeof sheet.request;
    method: 'alipay_app' | 'wechat_app';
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
  const supportsDomesticNativePay =
    distributionChannel === 'production-apk' ||
    distributionChannel === 'production-domestic-stores';
  const supportsAlipay = supportsDomesticNativePay;
  const domesticOrigin =
    supportsDomesticNativePay && isSignedIn && !isEnterprise ? cloudState.apiOrigin : undefined;
  const alipayOrigin = domesticOrigin;
  const hasAlipayAction = primaryMethod === 'alipay_app' || secondaryMethods.includes('alipay_app');
  const hasWechatAction = primaryMethod === 'wechat_app' || secondaryMethods.includes('wechat_app');
  const canStartAlipay = Boolean(
    alipayOrigin &&
    accountId &&
    hasAlipayAction &&
    !cloudState.accountIssue &&
    cloud.getAlipayQuote &&
    cloud.createAlipayPurchase,
  );
  const canStartWechat = Boolean(
    domesticOrigin &&
    accountId &&
    hasWechatAction &&
    isNativeWechatPayAvailable(Platform.OS) &&
    !cloudState.accountIssue &&
    cloud.getWechatQuote &&
    cloud.createWechatPurchase,
  );
  const availableDomesticMethods = [primaryMethod, ...secondaryMethods].filter(
    (method): method is 'alipay_app' | 'wechat_app' =>
      (method === 'alipay_app' && canStartAlipay) || (method === 'wechat_app' && canStartWechat),
  );
  const requestedDomesticMethod =
    selectedDomesticMethodState?.request === sheet.request
      ? selectedDomesticMethodState.method
      : undefined;
  const selectedDomesticMethod =
    requestedDomesticMethod && availableDomesticMethods.includes(requestedDomesticMethod)
      ? requestedDomesticMethod
      : availableDomesticMethods[0];
  const effectivePrimaryMethod =
    availableDomesticMethods.length > 0 && selectedDomesticMethod
      ? selectedDomesticMethod
      : primaryMethod;

  const canCheckAlipayReturn = Boolean(
    alipayOrigin &&
    accountId &&
    !cloudState.accountIssue &&
    (cloud.checkAlipayPurchase || cloud.getAlipayPurchase),
  );
  const canCheckWechatReturn = Boolean(
    domesticOrigin &&
    accountId &&
    !cloudState.accountIssue &&
    (cloud.checkWechatPurchase || cloud.getWechatPurchase),
  );
  const trackedReturn = useSyncExternalStore(
    alipayReturnTracker.subscribe,
    alipayReturnTracker.getSnapshot,
    alipayReturnTracker.getSnapshot,
  );
  const trackedWechatReturn = useSyncExternalStore(
    wechatReturnTracker.subscribe,
    wechatReturnTracker.getSnapshot,
    wechatReturnTracker.getSnapshot,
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
  const activeLaunchTokenRef = useRef<unknown>(undefined);
  const dismissedLaunchTokenRef = useRef<unknown>(undefined);
  const [dismissedLaunchToken, setDismissedLaunchToken] = useState<unknown>(undefined);

  function handleAlipayResult(result: AlipayLaunchResult) {
    if (dismissedLaunchTokenRef.current !== undefined || !getSubscriptionSheetState().open) {
      dismissedLaunchTokenRef.current = undefined;
      setDismissedLaunchToken(undefined);
      alipay.dismiss();
    }
    switch (result.status) {
      case 'paid':
        haptics.success();
        toast.show({ label: t('cloud.billing.purchaseSuccess'), variant: 'success' });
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
    planId: inFlightAlipayLaunch?.planId ?? selectedPlan?.id,
    sheetOpen: sheet.open || Boolean(inFlightAlipayLaunch),
    canStart: canStartAlipay,
    markReturnPending: (purchase, selection) => {
      if (!alipayOrigin || !accountId) return undefined;
      const token = alipayReturnTracker.markLaunched({
        apiOrigin: alipayOrigin,
        accountId,
        planId: selection.planId,
        planTitle: selection.planTitle,
        purchase,
      });
      activeLaunchTokenRef.current = token;
      setInFlightAlipayLaunch({ token, planId: selection.planId });
      return token;
    },
    clearReturnPending: (token) => {
      if (token === undefined || activeLaunchTokenRef.current === token) {
        activeLaunchTokenRef.current = undefined;
        setInFlightAlipayLaunch((current) =>
          token === undefined || current?.token === token ? undefined : current,
        );
      }
      alipayReturnTracker.clearLaunch(token);
    },
    onResult: handleAlipayResult,
  });
  function handleWechatResult(result: WechatLaunchResult) {
    switch (result.status) {
      case 'paid':
        haptics.success();
        toast.show({ label: t('cloud.billing.purchaseSuccess'), variant: 'success' });
        break;
      case 'already_active':
        if (getActiveCloudEntitlements(cloud.getState()).length > 0) {
          haptics.success();
          toast.show({ label: t('cloud.billing.restoredActive'), variant: 'success' });
        } else if (result.reason === 'payment_verification_pending') {
          toast.show({ label: t('cloud.wechat.confirmingTimeout') });
        } else {
          toast.show({ label: t('cloud.billing.restoreFailed'), variant: 'danger' });
        }
        break;
      case 'quote_expired':
        toast.show({ label: t('cloud.wechat.quoteExpired') });
        break;
      case 'wechat_not_installed':
        toast.show({ label: t('cloud.wechat.appUnavailable'), variant: 'danger' });
        break;
      case 'cancelled':
        toast.show({ label: t('cloud.wechat.paymentCancelled') });
        break;
      case 'failed':
        toast.show({
          label: t(billingErrorKey(result.code) ?? 'cloud.billing.checkoutFailed'),
          variant: 'danger',
        });
        break;
    }
  }

  const wechat = useWechatCheckout({
    cloud,
    apiOrigin: domesticOrigin,
    accountId,
    planId: selectedPlan?.id,
    sheetOpen: sheet.open,
    canStart: canStartWechat,
    markReturnPending: (purchase, selection) => {
      if (!domesticOrigin || !accountId) return undefined;
      return wechatReturnTracker.markLaunched({
        apiOrigin: domesticOrigin,
        accountId,
        planId: selection.planId,
        planTitle: selection.planTitle,
        purchase,
      });
    },
    clearReturnPending: (token) => wechatReturnTracker.clearLaunch(token),
    onSdkReturned: () => {
      wechatReturnTracker.checkNow({
        cloud,
        onOutcome: (outcome) => showWechatReturnOutcomeFeedback(outcome, { cloud, t, toast }),
      });
    },
    onResult: handleWechatResult,
  });
  if (!alipay.busy && dismissedLaunchToken !== undefined) {
    setDismissedLaunchToken(undefined);
  }
  useLayoutEffect(() => {
    if (!alipay.busy) {
      activeLaunchTokenRef.current = undefined;
      dismissedLaunchTokenRef.current = undefined;
    }
  });
  useEffect(() => {
    if (alipay.busy || !inFlightAlipayLaunch) return;
    let cancelled = false;
    queueMicrotask(() => {
      if (!cancelled) {
        setInFlightAlipayLaunch((current) =>
          current?.token === inFlightAlipayLaunch.token ? undefined : current,
        );
      }
    });
    return () => {
      cancelled = true;
    };
  }, [alipay.busy, inFlightAlipayLaunch, setInFlightAlipayLaunch]);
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
  const isLaunchDismissed = Boolean(dismissedLaunchToken !== undefined && alipay.busy);
  const isBackgroundCheckingAlipay = Boolean(
    trackedReturn &&
    !trackedReturn.panelVisible &&
    trackedReturn.apiOrigin === alipayOrigin &&
    trackedReturn.accountId === accountId &&
    trackedReturn.phase === 'checking',
  );
  const alipayView =
    isSignedIn && !requiresSignIn && !summary.isSubscribed
      ? activeTrackedReturn?.phase === 'checking'
        ? awaitingReturnView
        : isLaunchDismissed
          ? undefined
          : (alipay.view ?? awaitingReturnView)
      : undefined;
  const hasAlipayView = Boolean(alipayView);
  const activeTrackedWechatReturn =
    !summary.isSubscribed &&
    trackedWechatReturn &&
    trackedWechatReturn.panelVisible &&
    trackedWechatReturn.apiOrigin === domesticOrigin &&
    trackedWechatReturn.accountId === accountId
      ? trackedWechatReturn
      : undefined;
  const awaitingWechatReturnView = activeTrackedWechatReturn
    ? {
        type: 'awaiting_return' as const,
        purchase: activeTrackedWechatReturn.purchase,
        selection: {
          planId: activeTrackedWechatReturn.planId,
          planTitle: activeTrackedWechatReturn.planTitle,
        },
        phase: activeTrackedWechatReturn.phase,
      }
    : undefined;
  const wechatView =
    isSignedIn && !requiresSignIn && !summary.isSubscribed
      ? activeTrackedWechatReturn?.phase === 'checking'
        ? awaitingWechatReturnView
        : (wechat.view ?? awaitingWechatReturnView)
      : undefined;
  const hasWechatView = Boolean(wechatView);
  const isCheckoutActiveRef = useRef(false);
  useLayoutEffect(() => {
    isCheckoutActiveRef.current = hasAlipayView || hasWechatView;
  }, [hasAlipayView, hasWechatView]);
  const hideUpgradeSheet =
    !summary.isSubscribed &&
    !canShowUpgrade &&
    !activeTrackedReturn &&
    !activeTrackedWechatReturn &&
    !requiresSignIn;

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

  function beginAlipay(plan?: CloudPlanSummary) {
    if (!plan || kind || isCheckoutActiveRef.current || alipay.busy || isBackgroundCheckingAlipay) {
      return;
    }
    activeLaunchTokenRef.current = undefined;
    dismissedLaunchTokenRef.current = undefined;
    setDismissedLaunchToken(undefined);
    alipayReturnTracker.clearIdlePanel();
    wechatReturnTracker.clearIdlePanel();
    alipay.begin({ planId: plan.id, planTitle: plan.display_name });
  }

  function beginWechat(plan?: CloudPlanSummary) {
    if (!plan || kind || isCheckoutActiveRef.current || wechat.busy) return;
    alipayReturnTracker.clearIdlePanel();
    wechatReturnTracker.clearIdlePanel();
    wechat.begin({ planId: plan.id, planTitle: plan.display_name });
  }

  function dismissAlipayPanel() {
    isCheckoutActiveRef.current = false;
    const tracked = alipayReturnTracker.getSnapshot();
    const hasTrackedReturn = Boolean(
      tracked &&
      tracked.apiOrigin === alipayOrigin &&
      tracked.accountId === accountId &&
      (tracked.phase === 'waiting' || tracked.phase === 'checking'),
    );
    const inFlightLaunchToken = activeLaunchTokenRef.current;
    if (inFlightLaunchToken !== undefined) {
      dismissedLaunchTokenRef.current = inFlightLaunchToken;
      setDismissedLaunchToken(inFlightLaunchToken);
      alipayReturnTracker.hidePanel({ keepPending: true });
      return;
    }
    alipay.dismiss();
    alipayReturnTracker.hidePanel({ keepPending: hasTrackedReturn });
  }

  function dismissWechatPanel() {
    isCheckoutActiveRef.current = false;
    wechat.dismiss();
    wechatReturnTracker.hidePanel();
  }

  function runIfCheckoutActive(action: () => void) {
    if (!isCheckoutActiveRef.current) return;
    action();
  }

  function checkTrackedAlipayReturn() {
    alipayReturnTracker.checkNow({
      cloud,
      onOutcome: (outcome) => showAlipayReturnOutcomeFeedback(outcome, { cloud, t, toast }),
    });
  }

  function checkTrackedWechatReturn() {
    wechatReturnTracker.checkNow({
      cloud,
      onOutcome: (outcome) => showWechatReturnOutcomeFeedback(outcome, { cloud, t, toast }),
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
    const checkoutScopeKey =
      isSignedIn && !requiresSignIn && alipayOrigin && accountId
        ? JSON.stringify([alipayOrigin, accountId])
        : undefined;
    const sharedActions = {
      checkoutScopeKey,
      region: resolution.region,
      storeChannel,
      isPrimaryBusy: kind === 'submitting' || isBackgroundCheckingAlipay || isLaunchDismissed,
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

    let checkoutPanel: SubscriptionSheetActionProps['checkoutPanel'];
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
            onConfirm={(accepted) =>
              runIfCheckoutActive(() => {
                activeLaunchTokenRef.current = undefined;
                alipay.submit(accepted);
              })
            }
            quote={alipayView.quote}
          />
        ) : alipayView.type === 'resume' ? (
          <AlipayResumeFooter
            busy={alipay.busy}
            canConfirm={canStartAlipay && !summary.isSubscribed}
            onConfirm={() =>
              runIfCheckoutActive(() => {
                activeLaunchTokenRef.current = undefined;
                alipay.submit(true);
              })
            }
          />
        ) : alipayView.type === 'awaiting_return' && activeTrackedReturn ? (
          <AlipayAwaitingReturnFooter
            busy={activeTrackedReturn.phase === 'checking' || alipay.busy}
            canConfirm={canCheckAlipayReturn && !summary.isSubscribed}
            onCheckStatus={() => runIfCheckoutActive(checkTrackedAlipayReturn)}
            onReopenAlipay={
              canStartAlipay &&
              !activeTrackedReturn.verificationPending &&
              activeTrackedReturn.purchase.status === 'awaiting_payment'
                ? () =>
                    runIfCheckoutActive(() => {
                      activeLaunchTokenRef.current = undefined;
                      dismissedLaunchTokenRef.current = undefined;
                      setDismissedLaunchToken(undefined);
                      alipay.reopen({
                        purchase: activeTrackedReturn.purchase,
                        selection: alipayView.selection,
                      });
                    })
                : undefined
            }
          />
        ) : undefined;
      checkoutPanel = {
        title: t('cloud.billing.channelAlipayApp'),
        onDismiss: dismissAlipayPanel,
        body: <AlipayCheckoutPanel intervalLabel={intervalLabel} view={alipayView} />,
        footer,
      };
    }

    if (!checkoutPanel && wechatView) {
      const price =
        wechatView.type !== 'loading'
          ? summary.availablePaidPlans.find((item) => item.id === wechatView.selection.planId)
              ?.subscription_price
          : undefined;
      const intervalLabel = price
        ? formatSubscriptionPrice(price, i18n.resolvedLanguage ?? i18n.language, t).intervalLabel
        : undefined;
      const footer =
        wechatView.type === 'quote' ? (
          <WechatQuoteFooter
            busy={wechat.busy}
            canConfirm={canStartWechat && !summary.isSubscribed}
            onConfirm={(accepted) => runIfCheckoutActive(() => wechat.submit(accepted))}
            quote={wechatView.quote}
          />
        ) : wechatView.type === 'resume' ? (
          <WechatResumeFooter
            busy={wechat.busy}
            canConfirm={canStartWechat && !summary.isSubscribed}
            onConfirm={() => runIfCheckoutActive(() => wechat.submit(true))}
          />
        ) : wechatView.type === 'awaiting_return' && activeTrackedWechatReturn ? (
          <WechatAwaitingReturnFooter
            busy={activeTrackedWechatReturn.phase === 'checking' || wechat.busy}
            canConfirm={canCheckWechatReturn && !summary.isSubscribed}
            onCheckStatus={() => runIfCheckoutActive(checkTrackedWechatReturn)}
            onReopenWechat={
              canStartWechat &&
              !activeTrackedWechatReturn.verificationPending &&
              activeTrackedWechatReturn.purchase.status === 'awaiting_payment'
                ? () =>
                    runIfCheckoutActive(() =>
                      wechat.reopen({
                        purchase: activeTrackedWechatReturn.purchase,
                        selection: wechatView.selection,
                      }),
                    )
                : undefined
            }
          />
        ) : undefined;
      checkoutPanel = {
        title: t('cloud.billing.channelWechatApp'),
        onDismiss: dismissWechatPanel,
        body: <WechatCheckoutPanel intervalLabel={intervalLabel} view={wechatView} />,
        footer,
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
      (effectivePrimaryMethod === 'alipay_app' || effectivePrimaryMethod === 'alipay_web');
    const hasPendingPurchase = Boolean(
      isAndroidCnAlipayCheckout && !cloudState.accountIssue && plan?.pending_purchase_id,
    );
    const planUnavailable =
      primarySurface === 'web' && plan?.purchase_available === false && !hasPendingPurchase;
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
      !resolution.canPurchase ||
      Boolean(cloudState.accountIssue) ||
      planUnavailable ||
      !plan ||
      (effectivePrimaryMethod === 'alipay_app' && !canStartAlipay) ||
      (effectivePrimaryMethod === 'wechat_app' && !canStartWechat) ||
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
      !hasPendingPurchase &&
      primarySurface === 'native' &&
      hasSecondaryWebCheckoutMethod &&
      !cloudState.accountIssue &&
      cloud.createWebCheckout &&
      plan &&
      plan.purchase_available !== false
        ? plan.id
        : undefined;
    const domesticPaymentOptions =
      availableDomesticMethods.length > 1
        ? availableDomesticMethods.map((method) => ({
            id: method,
            label: t(
              method === 'wechat_app'
                ? 'cloud.billing.channelWechatApp'
                : 'cloud.billing.channelAlipayApp',
            ),
          }))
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
        ? effectivePrimaryMethod === 'alipay_app'
          ? t('cloud.alipay.resumeNotice')
          : undefined
        : !isBillingLoading && formattedIntroOffer
          ? formattedIntroOffer.renewalFootnote
          : undefined;
    return {
      ...sharedActions,
      ...(checkoutPanel && { checkoutPanel }),
      ...(domesticPaymentOptions && {
        paymentMethods: domesticPaymentOptions,
        selectedPaymentMethod: selectedDomesticMethod,
        onSelectPaymentMethod: (method) =>
          setSelectedDomesticMethodState({ request: sheet.request, method }),
      }),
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
          : effectivePrimaryMethod === 'alipay_app'
            ? beginAlipay
            : effectivePrimaryMethod === 'wechat_app'
              ? beginWechat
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
      sheet.open && canPresent && request && pathname === '/subscription'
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
    () => () => {
      alipayReturnTracker.hidePanel({ keepPending: true });
      wechatReturnTracker.hidePanel();
    },
    [alipayReturnTracker, sheet.request, wechatReturnTracker],
  );

  return null;
}
