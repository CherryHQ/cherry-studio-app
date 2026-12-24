import { useToast } from '@cherrystudio/ui/components';
import { haptics } from '@cherrystudio/ui/haptics';
import { useGlobalSearchParams, usePathname, useRouter } from 'expo-router';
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
  isAccountRoute,
  rememberAccountReturnTo,
  useAccount,
  useAccountErrorReporter,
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
import {
  canShowCloudUpgradeEntries,
  cloudBillingMethodSurface,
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
import { createDomesticCheckoutController } from './domesticCheckoutController';
import {
  DomesticAwaitingReturnFooter,
  DomesticCheckoutPanel,
  DomesticQuoteFooter,
  DomesticResumeFooter,
} from './DomesticCheckoutPanel';
import {
  type DomesticCheckoutMethod,
  type DomesticLaunchResult,
  getDomesticCheckoutDriver,
  isDomesticCheckoutMethod,
  resolveDomesticBillingErrorKey,
} from './domesticCheckoutRegistry';
import {
  createDomesticReturnTracker,
  type DomesticReturnOutcome,
  type DomesticReturnTracker,
} from './domesticReturnTracker';
import { isNativeStoreBillingAvailable } from './storeBillingClient';
import type { SubscriptionH5StorePrice } from './subscriptionH5Bridge';
import { resolveSubscriptionH5Url } from './subscriptionH5Config';
import type { SubscriptionSheetActionProps } from './SubscriptionSheet';
import {
  clearSubscriptionLoginReturn,
  closeSubscriptionSheet,
  consumeSubscriptionLoginReturn,
  getSubscriptionSheetState,
  matchesSubscriptionLoginReturn,
  openSubscriptionSheet,
  rememberSubscriptionLoginReturn,
  SUBSCRIPTION_ROUTE_PATH,
  type SubscriptionSheetRequest,
  type SubscriptionSheetState,
  useSubscriptionSheetState,
} from './subscriptionSheetStore';
import { useDomesticCheckout } from './useDomesticCheckout';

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
type AdoptedModelState = Readonly<{
  accountId?: string;
  request: SubscriptionSheetRequest | null;
  name: string;
}>;

function showDomesticReturnOutcomeFeedback(
  outcome: DomesticReturnOutcome,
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
      toast.show({ label: t(getDomesticCheckoutDriver(outcome.method).i18n.confirmingTimeout) });
      break;
    case 'closed':
      toast.show({
        label: t(billingErrorKey(outcome.code) ?? 'cloud.wechat.orderFailed'),
        variant: 'danger',
      });
      break;
    case 'review':
      toast.show({ label: t('cloud.wechat.orderUnderReview') });
      break;
    case 'revoked':
      toast.show({ label: t('cloud.wechat.orderRevoked') });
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
  return resolveDomesticBillingErrorKey(code) ?? storeBillingErrorKey(code);
}

export function CloudSubscriptionSheetHost() {
  const [domesticReturnTracker] = useState(() => createDomesticReturnTracker());
  const [adoptedModelState, setAdoptedModelState] = useState<AdoptedModelState>();
  const pendingExternalReturnRef = useRef<PendingExternalReturn | null>(null);
  const retryStoreProductsRef = useRef<() => void>(null);
  const loginReturnRequestRef = useRef<SubscriptionSheetRequest | null>(null);
  return (
    <>
      <CloudSubscriptionLoginReturnObserver loginReturnRequestRef={loginReturnRequestRef} />
      <CloudSubscriptionBillingBridgeHost
        domesticReturnTracker={domesticReturnTracker}
        onDefaultModelAdopted={setAdoptedModelState}
        pendingExternalReturnRef={pendingExternalReturnRef}
        retryStoreProductsRef={retryStoreProductsRef}
      />
      <CloudSubscriptionSheetPresentation
        adoptedModelState={adoptedModelState}
        domesticReturnTracker={domesticReturnTracker}
        loginReturnRequestRef={loginReturnRequestRef}
        pendingExternalReturnRef={pendingExternalReturnRef}
        retryStoreProductsRef={retryStoreProductsRef}
      />
    </>
  );
}

function CloudSubscriptionLoginReturnObserver({
  loginReturnRequestRef,
}: {
  loginReturnRequestRef: RefObject<SubscriptionSheetRequest | null>;
}) {
  const { state: cloudState } = useCloud();
  const { state: account } = useAccount();
  const router = useRouter();
  const pathname = usePathname();
  const { subscriptionReturn } = useGlobalSearchParams();
  const returnToken = getSingleRouteParam(subscriptionReturn);
  const { isEnterprise, isSignedIn } = account;
  const isRestoring = account.isRestoringSession || account.isRestoringCommunitySession;
  const isSubscribed = getActiveCloudEntitlements(cloudState).length > 0;
  const billingPhase = cloudState.billing?.phase;
  const billingSettled =
    billingPhase !== undefined && billingPhase !== 'idle' && billingPhase !== 'loading';
  const hideUpgradeSheet =
    !isSubscribed &&
    billingSettled &&
    !canShowCloudUpgradeEntries({
      platform: Platform.OS,
      distributionChannel: cloudState.distributionChannel ?? null,
      billingState: cloudState.billing,
    });

  useEffect(() => {
    if (isEnterprise || hideUpgradeSheet) {
      clearSubscriptionLoginReturn();
      if (returnToken) router.setParams?.({ subscriptionReturn: undefined });
      return;
    }
    if (isAccountRoute(pathname) || isRestoring) return;

    const matchesReturn = matchesSubscriptionLoginReturn(pathname, returnToken);
    if (!matchesReturn) return;

    if (pathname !== SUBSCRIPTION_ROUTE_PATH) {
      clearSubscriptionLoginReturn();
      router.setParams?.({ subscriptionReturn: undefined });
      return;
    }

    if (!isSignedIn) {
      if (!account.isBusy) {
        clearSubscriptionLoginReturn();
        router.setParams?.({ subscriptionReturn: undefined });
      }
      return;
    }

    const recovered = consumeSubscriptionLoginReturn(pathname, returnToken);
    router.setParams?.({ subscriptionReturn: undefined });
    if (!getSubscriptionSheetState().open && recovered) {
      openSubscriptionSheet(recovered);
      loginReturnRequestRef.current = getSubscriptionSheetState().request;
    }
  }, [
    account.isBusy,
    hideUpgradeSheet,
    isEnterprise,
    isRestoring,
    isSignedIn,
    loginReturnRequestRef,
    pathname,
    returnToken,
    router,
  ]);

  return null;
}

function CloudSubscriptionBillingBridgeHost({
  domesticReturnTracker,
  onDefaultModelAdopted,
  pendingExternalReturnRef,
  retryStoreProductsRef,
}: {
  domesticReturnTracker: DomesticReturnTracker;
  onDefaultModelAdopted: Dispatch<SetStateAction<AdoptedModelState | undefined>>;
  pendingExternalReturnRef: RefObject<PendingExternalReturn | null>;
  retryStoreProductsRef: RefObject<(() => void) | null>;
}) {
  const { cloud, state } = useCloud();
  const { state: account } = useAccount();
  const { toast } = useToast();
  const { t } = useTranslation();
  const accountId = state.account?.account.id;
  const onDefaultModelSwitch = useEffectEvent(({ modelName }: CloudDefaultModelSwitch) => {
    toast.show({ label: t('cloud.subscription.defaultModelSwitched', { model: modelName }) });
    const sheetState = getSubscriptionSheetState();
    if (sheetState.open) {
      onDefaultModelAdopted({
        accountId,
        request: sheetState.request,
        name: modelName,
      });
    }
  });
  useEffect(
    () => cloud.subscribeDefaultModelSwitch?.((model) => onDefaultModelSwitch(model)),
    [cloud],
  );
  const { isEnterprise, isSignedIn } = account;
  const isRestoring = account.isRestoringSession || account.isRestoringCommunitySession;
  const isSubscribed = getActiveCloudEntitlements(state).length > 0;
  const apiOrigin = state.apiOrigin;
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
    domesticReturnTracker.clearForScopeChange(apiOrigin, accountId, isSignedIn && !isEnterprise, {
      restoring: isRestoring,
    });
  }, [
    accountId,
    apiOrigin,
    cloud,
    distributionChannel,
    domesticReturnTracker,
    isEnterprise,
    isRestoring,
    isSignedIn,
    pendingExternalReturnRef,
    t,
    toast,
  ]);

  const checkRestoredReturn = useEffectEvent(() => {
    if (!isSignedIn || isEnterprise || isRestoring || !apiOrigin || !accountId || isSubscribed) {
      return;
    }
    const restored = domesticReturnTracker.restoreForScope({
      apiOrigin,
      accountId,
      showPanel: getSubscriptionSheetState().open,
    });
    if (restored?.leftForeground) {
      domesticReturnTracker.checkNow({
        cloud,
        onOutcome: (outcome) => {
          const latest = foregroundContext.current;
          showDomesticReturnOutcomeFeedback(outcome, {
            cloud: latest.cloud,
            t: latest.t,
            toast: latest.toast,
          });
        },
      });
    }
  });

  useEffect(() => {
    checkRestoredReturn();
  }, [accountId, apiOrigin, isEnterprise, isRestoring, isSignedIn, isSubscribed]);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (appState) => {
      if (appState !== 'active') {
        if (pendingExternalReturnRef.current)
          pendingExternalReturnRef.current.leftForeground = true;
        domesticReturnTracker.markLeftForeground();
        return;
      }
      const current = foregroundContext.current;
      if (current.isEnterprise) return;
      const { open } = getSubscriptionSheetState();
      if (!current.isSignedIn) {
        if (open) retryStoreProductsRef.current?.();
        return;
      }
      const tracked = domesticReturnTracker.getSnapshot();
      const checkedDomesticReturn = Boolean(
        tracked?.leftForeground && tracked.accountId === current.accountId,
      );
      if (checkedDomesticReturn) {
        domesticReturnTracker.checkNow({
          cloud: current.cloud,
          onOutcome: (outcome) => {
            const latest = foregroundContext.current;
            showDomesticReturnOutcomeFeedback(outcome, {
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
        !checkedDomesticReturn &&
        !hadExternalReturn &&
        (open || current.distributionChannel === 'production-google-play')
      ) {
        void current.cloud.refreshBillingMethods?.('if-stale').catch(() => {});
      }
      if (open) retryStoreProductsRef.current?.();
    });
    return () => {
      subscription.remove();
      domesticReturnTracker.cancelActiveCheck();
    };
  }, [domesticReturnTracker, pendingExternalReturnRef, retryStoreProductsRef]);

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
  adoptedModelState,
  domesticReturnTracker,
  loginReturnRequestRef,
  pendingExternalReturnRef,
  retryStoreProductsRef,
}: {
  adoptedModelState: AdoptedModelState | undefined;
  domesticReturnTracker: DomesticReturnTracker;
  loginReturnRequestRef: RefObject<SubscriptionSheetRequest | null>;
  pendingExternalReturnRef: RefObject<PendingExternalReturn | null>;
  retryStoreProductsRef: RefObject<(() => void) | null>;
}) {
  const sheet = useSubscriptionSheetState();
  const [cachedStoreProducts, setCachedStoreProducts] = useState<StoreProducts>();
  const [inFlightDomesticLaunch, setInFlightDomesticLaunch] = useState<{
    token: unknown;
    planId: string;
  }>();
  // Store actions can finish and report feedback after the sheet is dismissed.
  const billingAction = useAsyncAction<BillingAction>({ mode: 'drop' });

  if (!sheet.open && !inFlightDomesticLaunch) return null;
  return (
    <CloudSubscriptionSheetContent
      adoptedModelState={adoptedModelState}
      billingAction={billingAction}
      cachedStoreProducts={cachedStoreProducts}
      domesticReturnTracker={domesticReturnTracker}
      inFlightDomesticLaunch={inFlightDomesticLaunch}
      loginReturnRequestRef={loginReturnRequestRef}
      pendingExternalReturnRef={pendingExternalReturnRef}
      retryStoreProductsRef={retryStoreProductsRef}
      setCachedStoreProducts={setCachedStoreProducts}
      setInFlightDomesticLaunch={setInFlightDomesticLaunch}
      sheet={sheet}
    />
  );
}

function CloudSubscriptionSheetContent({
  adoptedModelState,
  domesticReturnTracker,
  inFlightDomesticLaunch,
  loginReturnRequestRef,
  billingAction: { kind, run },
  cachedStoreProducts,
  pendingExternalReturnRef,
  retryStoreProductsRef,
  setCachedStoreProducts,
  setInFlightDomesticLaunch,
  sheet,
}: {
  adoptedModelState: AdoptedModelState | undefined;
  billingAction: ReturnType<typeof useAsyncAction<BillingAction>>;
  cachedStoreProducts: StoreProducts | undefined;
  domesticReturnTracker: DomesticReturnTracker;
  inFlightDomesticLaunch: { token: unknown; planId: string } | undefined;
  loginReturnRequestRef: RefObject<SubscriptionSheetRequest | null>;
  pendingExternalReturnRef: RefObject<PendingExternalReturn | null>;
  retryStoreProductsRef: RefObject<(() => void) | null>;
  setCachedStoreProducts: Dispatch<SetStateAction<StoreProducts | undefined>>;
  setInFlightDomesticLaunch: Dispatch<
    SetStateAction<{ token: unknown; planId: string } | undefined>
  >;
  sheet: SubscriptionSheetState;
}) {
  const { cloud, state: cloudState } = useCloud();
  const { account: accountModule, state: account } = useAccount();
  const reportAccountError = useAccountErrorReporter('CloudSubscriptionSheetHost');
  const { toast } = useToast();
  const { t, i18n } = useTranslation();
  const { isEnterprise, isSignedIn } = account;
  const isRestoring = account.isRestoringSession || account.isRestoringCommunitySession;
  const handledRequest = useRef<SubscriptionSheetRequest | null>(null);
  const pendingPostSignInRestoreRef = useRef(false);
  const router = useRouter();
  const pathname = usePathname();
  const [authFlow, setAuthFlow] = useState<'idle' | 'signing_in' | 'syncing'>('idle');
  const [selectedPlanState, setSelectedPlanState] = useState<{
    request: typeof sheet.request;
    id: string;
  }>();
  const [selectedDomesticMethodState, setSelectedDomesticMethodState] = useState<{
    request: typeof sheet.request;
    method: DomesticCheckoutMethod;
  }>();
  const [sessionState, setSessionState] = useState<{
    request: typeof sheet.request;
    enteredUnsubscribedInH5: boolean;
    sawSignedInUnsubscribed: boolean;
  }>({
    request: sheet.request,
    enteredUnsubscribedInH5: false,
    sawSignedInUnsubscribed: false,
  });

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
  const baseSession =
    sessionState.request === sheet.request
      ? sessionState
      : {
          request: sheet.request,
          enteredUnsubscribedInH5: false,
          sawSignedInUnsubscribed: false,
        };
  const h5Url = resolveSubscriptionH5Url({
    isSubscribed: summary.isSubscribed,
    allowSubscribedH5: baseSession.enteredUnsubscribedInH5,
    trustedOrigin: cloudState.apiOrigin,
    devOverrideUrl: __DEV__ ? process.env.EXPO_PUBLIC_SUBSCRIPTION_H5_URL : undefined,
  });
  const nextEnteredUnsubscribedInH5 =
    baseSession.enteredUnsubscribedInH5 || Boolean(h5Url && !summary.isSubscribed);
  const nextSawSignedInUnsubscribed =
    baseSession.sawSignedInUnsubscribed ||
    Boolean(isSignedIn && cloudState.phase === 'ready' && !summary.isSubscribed);
  if (
    sessionState.request !== sheet.request ||
    sessionState.enteredUnsubscribedInH5 !== nextEnteredUnsubscribedInH5 ||
    sessionState.sawSignedInUnsubscribed !== nextSawSignedInUnsubscribed
  ) {
    setSessionState({
      request: sheet.request,
      enteredUnsubscribedInH5: nextEnteredUnsubscribedInH5,
      sawSignedInUnsubscribed: nextSawSignedInUnsubscribed,
    });
  }
  const adoptedModelName =
    adoptedModelState?.request === sheet.request && adoptedModelState?.accountId === accountId
      ? adoptedModelState.name
      : undefined;

  const { distributionChannel, primaryMethod, secondaryMethods, storeChannel } = resolution;
  const supportsDomesticNativePay =
    distributionChannel === 'production-apk' ||
    distributionChannel === 'production-domestic-stores';
  const supportsAlipay = supportsDomesticNativePay;
  const domesticOrigin =
    supportsDomesticNativePay && isSignedIn && !isEnterprise ? cloudState.apiOrigin : undefined;
  const availableBillingMethods = new Set([primaryMethod, ...secondaryMethods]);
  const canStartDomesticMethod = (method: DomesticCheckoutMethod) => {
    const driver = getDomesticCheckoutDriver(method);
    return Boolean(
      domesticOrigin &&
      accountId &&
      availableBillingMethods.has(method) &&
      driver.isAvailable(Platform.OS) &&
      !cloudState.accountIssue &&
      driver.canStart(cloud),
    );
  };
  const availableDomesticMethods = [primaryMethod, ...secondaryMethods].filter(
    (method): method is DomesticCheckoutMethod =>
      isDomesticCheckoutMethod(method) && canStartDomesticMethod(method),
  );
  const requestedDomesticMethod =
    selectedDomesticMethodState?.request === sheet.request
      ? selectedDomesticMethodState.method
      : undefined;
  const selectedPlan =
    summary.availablePaidPlans.find((plan) => plan.id === requestedPlanId) ??
    summary.featuredAvailablePlan ??
    summary.availablePaidPlans[0];
  function resolvePlanPendingPurchase(plan: CloudPlanSummary | undefined) {
    if (
      Platform.OS !== 'android' ||
      !supportsDomesticNativePay ||
      storeChannel ||
      resolution.region !== 'cn' ||
      cloudState.accountIssue ||
      !plan
    ) {
      return undefined;
    }
    if (plan.pending_purchase) return plan.pending_purchase;
    if (plan.pending_purchase_id) {
      return { id: plan.pending_purchase_id, method: 'alipay_app' as const };
    }
    return undefined;
  }
  const activePendingPurchase = resolvePlanPendingPurchase(selectedPlan);
  const defaultDomesticMethod =
    activePendingPurchase &&
    isDomesticCheckoutMethod(activePendingPurchase.method) &&
    availableDomesticMethods.includes(activePendingPurchase.method)
      ? activePendingPurchase.method
      : availableDomesticMethods[0];
  const selectedDomesticMethod =
    requestedDomesticMethod && availableDomesticMethods.includes(requestedDomesticMethod)
      ? requestedDomesticMethod
      : defaultDomesticMethod;
  const effectivePrimaryMethod =
    availableDomesticMethods.length > 0 && selectedDomesticMethod
      ? selectedDomesticMethod
      : primaryMethod;

  const canCheckDomesticReturn = (method: DomesticCheckoutMethod) =>
    Boolean(
      domesticOrigin &&
      accountId &&
      !cloudState.accountIssue &&
      getDomesticCheckoutDriver(method).canCheckReturn(cloud),
    );
  const trackedReturn = useSyncExternalStore(
    domesticReturnTracker.subscribe,
    domesticReturnTracker.getSnapshot,
    domesticReturnTracker.getSnapshot,
  );
  const activeTrackedReturn =
    !summary.isSubscribed &&
    trackedReturn &&
    trackedReturn.panelVisible &&
    trackedReturn.apiOrigin === domesticOrigin &&
    trackedReturn.accountId === accountId
      ? trackedReturn
      : undefined;

  const activeLaunchTokenRef = useRef<unknown>(undefined);
  const dismissedLaunchTokenRef = useRef<unknown>(undefined);
  const [dismissedLaunchToken, setDismissedLaunchToken] = useState<unknown>(undefined);

  function handleDomesticResult(method: DomesticCheckoutMethod, result: DomesticLaunchResult) {
    const driver = getDomesticCheckoutDriver(method);
    if (
      driver.keepPendingOnPanelHide &&
      (dismissedLaunchTokenRef.current !== undefined || !getSubscriptionSheetState().open)
    ) {
      dismissedLaunchTokenRef.current = undefined;
      setDismissedLaunchToken(undefined);
      domesticCheckout.dismiss();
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
          toast.show({ label: t(driver.i18n.confirmingTimeout) });
        } else {
          toast.show({ label: t('cloud.billing.restoreFailed'), variant: 'danger' });
        }
        break;
      case 'quote_expired':
        toast.show({ label: t(driver.i18n.quoteExpired) });
        break;
      case 'alipay_not_installed':
      case 'wechat_not_installed':
        toast.show({ label: t(driver.i18n.appUnavailable), variant: 'danger' });
        break;
      case 'cancelled':
        if (driver.i18n.paymentCancelled) {
          toast.show({ label: t(driver.i18n.paymentCancelled) });
        }
        break;
      case 'failed':
        if (
          result.code === 'WECHAT_LAUNCH_FAILED' ||
          result.code === 'WECHAT_PURCHASE_CONFLICT' ||
          result.code === 'ALIPAY_PURCHASE_CONFLICT'
        ) {
          void (cloud.refreshProvider?.() ?? cloud.refresh('manual')).catch(() => {});
        }
        toast.show({
          label: t(billingErrorKey(result.code) ?? 'cloud.billing.checkoutFailed'),
          variant: 'danger',
        });
        break;
    }
  }

  const domesticCheckout = useDomesticCheckout({
    cloud,
    apiOrigin: domesticOrigin,
    accountId,
    planId: inFlightDomesticLaunch?.planId ?? selectedPlan?.id,
    sheetOpen: sheet.open || Boolean(inFlightDomesticLaunch),
    canStartMethod: canStartDomesticMethod,
    markReturnPending: (method, purchase, selection) => {
      if (!domesticOrigin || !accountId) return undefined;
      const token = domesticReturnTracker.markLaunched({
        method,
        apiOrigin: domesticOrigin,
        accountId,
        planId: selection.planId,
        planTitle: selection.planTitle,
        purchase,
      });
      if (getDomesticCheckoutDriver(method).keepPendingOnPanelHide) {
        activeLaunchTokenRef.current = token;
        setInFlightDomesticLaunch({ token, planId: selection.planId });
      }
      return token;
    },
    clearReturnPending: (token) => {
      if (token === undefined || activeLaunchTokenRef.current === token) {
        activeLaunchTokenRef.current = undefined;
        setInFlightDomesticLaunch((current) =>
          token === undefined || current?.token === token ? undefined : current,
        );
      }
      domesticReturnTracker.clearLaunch(token);
    },
    onSdkReturned: () => {
      domesticReturnTracker.checkNow({
        cloud,
        onOutcome: (outcome) => showDomesticReturnOutcomeFeedback(outcome, { cloud, t, toast }),
      });
    },
    onResult: handleDomesticResult,
  });
  if (!domesticCheckout.busy && dismissedLaunchToken !== undefined) {
    setDismissedLaunchToken(undefined);
  }
  useLayoutEffect(() => {
    if (!domesticCheckout.busy) {
      activeLaunchTokenRef.current = undefined;
      dismissedLaunchTokenRef.current = undefined;
    }
  });
  useEffect(() => {
    if (domesticCheckout.busy || !inFlightDomesticLaunch) return;
    let cancelled = false;
    queueMicrotask(() => {
      if (!cancelled) {
        setInFlightDomesticLaunch((current) =>
          current?.token === inFlightDomesticLaunch.token ? undefined : current,
        );
      }
    });
    return () => {
      cancelled = true;
    };
  }, [domesticCheckout.busy, inFlightDomesticLaunch, setInFlightDomesticLaunch]);
  const mappings = storeChannel ? getStoreProductMappings(billingState, storeChannel) : [];
  const guestAppStorePlans =
    !isSignedIn && storeChannel === 'app_store'
      ? getPublicAppStorePlanProducts(summary.availablePaidPlans)
      : [];
  const nativeStore = getNativeStoreBilling();
  const webManageUrl =
    supportsAlipay &&
    !storeChannel &&
    domesticOrigin &&
    resolution.unavailableReason !== 'invalid_channel'
      ? `${domesticOrigin}/account`
      : undefined;
  const effectiveManageUrl = resolution.manageUrl ?? webManageUrl;
  const requiresSignIn =
    cloudState.accountIssue === 'reauth_required' ||
    (resolution.unavailableReason === 'legacy_session' &&
      cloudState.accountIssue !== 'account_disabled');
  const awaitingReturnView = activeTrackedReturn
    ? {
        type: 'awaiting_return' as const,
        method: activeTrackedReturn.method,
        purchase: activeTrackedReturn.purchase,
        selection: {
          planId: activeTrackedReturn.planId,
          planTitle: activeTrackedReturn.planTitle,
        },
        phase: activeTrackedReturn.phase,
      }
    : undefined;
  const isLaunchDismissed = Boolean(dismissedLaunchToken !== undefined && domesticCheckout.busy);
  const isBackgroundCheckingDomestic = Boolean(
    trackedReturn &&
    !trackedReturn.panelVisible &&
    trackedReturn.apiOrigin === domesticOrigin &&
    trackedReturn.accountId === accountId &&
    trackedReturn.phase === 'checking',
  );
  const domesticView =
    isSignedIn && !requiresSignIn && !summary.isSubscribed
      ? activeTrackedReturn?.phase === 'checking'
        ? awaitingReturnView
        : isLaunchDismissed
          ? undefined
          : (domesticCheckout.view ?? awaitingReturnView)
      : undefined;
  const hasDomesticView = Boolean(domesticView);
  const isCheckoutActiveRef = useRef(false);
  useLayoutEffect(() => {
    isCheckoutActiveRef.current = hasDomesticView;
  }, [hasDomesticView]);
  const billingWaiting =
    isSignedIn && (billingState?.phase === 'idle' || billingState?.phase === 'loading');
  const billingSettled =
    billingState?.phase !== undefined &&
    billingState.phase !== 'idle' &&
    billingState.phase !== 'loading';
  const authSettled = !account.isBusy && !isRestoring;
  const syncOutcome: 'enterprise' | 'signed_out' | 'error' | 'ready' | undefined =
    authFlow !== 'syncing'
      ? undefined
      : isEnterprise
        ? 'enterprise'
        : !authSettled
          ? undefined
          : !isSignedIn
            ? 'signed_out'
            : cloudState.phase === 'error' || cloudState.accountIssue
              ? 'error'
              : cloudState.phase === 'ready' && cloudState.plans !== null && billingSettled
                ? 'ready'
                : undefined;
  const isSyncing = authFlow === 'syncing' && syncOutcome === undefined;
  const effectiveAuthFlow: 'idle' | 'signing_in' | 'syncing' = isSyncing
    ? 'syncing'
    : authFlow === 'signing_in'
      ? 'signing_in'
      : 'idle';
  const hideUpgradeSheet =
    effectiveAuthFlow === 'idle' &&
    !billingWaiting &&
    !summary.isSubscribed &&
    !canShowUpgrade &&
    !activeTrackedReturn &&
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

  const checkRestoredSheetReturn = useEffectEvent(() => {
    if (!sheet.open || !domesticOrigin || !accountId || isEnterprise || summary.isSubscribed) {
      return;
    }
    const restored = domesticReturnTracker.restoreForScope({
      apiOrigin: domesticOrigin,
      accountId,
      showPanel: true,
    });
    if (restored?.leftForeground) {
      domesticReturnTracker.checkNow({
        cloud,
        onOutcome: (outcome) => showDomesticReturnOutcomeFeedback(outcome, { cloud, t, toast }),
      });
    }
  });

  useEffect(() => {
    checkRestoredSheetReturn();
  }, [accountId, domesticOrigin, isEnterprise, sheet.open, summary.isSubscribed]);

  const finishSyncing = useEffectEvent(
    (outcome: 'enterprise' | 'signed_out' | 'error' | 'ready') => {
      if (outcome === 'signed_out') clearSubscriptionLoginReturn();
      const shouldRestore = outcome === 'ready' && pendingPostSignInRestoreRef.current;
      pendingPostSignInRestoreRef.current = false;
      setAuthFlow('idle');
      if (shouldRestore && !summary.isSubscribed && resolution.supportsRestore) {
        void runBillingAction('restoring', () =>
          createCheckoutAdapter().restorePurchases({ storeChannel }),
        );
      }
    },
  );

  useEffect(() => {
    if (authFlow !== 'syncing') return;
    if (syncOutcome) {
      let cancelled = false;
      queueMicrotask(() => {
        if (!cancelled) finishSyncing(syncOutcome);
      });
      return () => {
        cancelled = true;
      };
    }
    if (!authSettled) return;
    const timer = setTimeout(() => {
      pendingPostSignInRestoreRef.current = false;
      setAuthFlow('idle');
    }, 10_000);
    return () => clearTimeout(timer);
  }, [authFlow, authSettled, syncOutcome]);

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

  function beginDomesticCheckout(method: DomesticCheckoutMethod, plan?: CloudPlanSummary) {
    if (
      !plan ||
      kind ||
      isCheckoutActiveRef.current ||
      domesticCheckout.busy ||
      isBackgroundCheckingDomestic
    ) {
      return;
    }
    if (getDomesticCheckoutDriver(method).keepPendingOnPanelHide) {
      activeLaunchTokenRef.current = undefined;
      dismissedLaunchTokenRef.current = undefined;
      setDismissedLaunchToken(undefined);
    }
    const serverPending = resolvePlanPendingPurchase(plan);
    const selection = { planId: plan.id, planTitle: plan.display_name };
    if (
      serverPending &&
      isDomesticCheckoutMethod(serverPending.method) &&
      serverPending.method !== method
    ) {
      const pendingMethod = serverPending.method;
      void runBillingAction('submitting', async () => {
        const cancelController = createDomesticCheckoutController({
          driver: getDomesticCheckoutDriver(pendingMethod),
          cloud,
        });
        const cancelled = await cancelController.cancelPendingPurchase({
          purchaseId: serverPending.id,
        });
        if (cancelled.status === 'paid') {
          domesticReturnTracker.clearLaunch();
          return { status: 'purchased_active' as const };
        }
        if (cancelled.status === 'already_active') {
          domesticReturnTracker.clearLaunch();
          return getActiveCloudEntitlements(cloud.getState()).length > 0
            ? { status: 'synced_active' as const }
            : { status: 'pending' as const };
        }
        if (cancelled.status === 'checking') {
          if (domesticOrigin && accountId) {
            domesticReturnTracker.markLaunched({
              method: pendingMethod,
              apiOrigin: domesticOrigin,
              accountId,
              planId: plan.id,
              planTitle: plan.display_name,
              purchase: cancelled.purchase,
            });
            domesticReturnTracker.checkNow({
              cloud,
              onOutcome: (outcome) =>
                showDomesticReturnOutcomeFeedback(outcome, { cloud, t, toast }),
            });
          }
          return { status: 'pending' as const };
        }
        if (cancelled.status === 'cancelled') {
          domesticReturnTracker.clearLaunch();
          void (cloud.refreshProvider?.() ?? cloud.refresh('manual')).catch(() => {});
          domesticCheckout.begin(method, selection);
          return { status: 'cancelled' as const };
        }
        return {
          status: 'failed' as const,
          ...(cancelled.code && { code: cancelled.code }),
        };
      });
      return;
    }
    if (serverPending && serverPending.method === method && method === 'wechat_app') {
      domesticReturnTracker.clearIdlePanel();
      domesticCheckout.resumeById(method, serverPending.id, selection);
      return;
    }
    domesticReturnTracker.clearIdlePanel();
    domesticCheckout.begin(method, selection);
  }

  function dismissDomesticPanel() {
    isCheckoutActiveRef.current = false;
    const tracked = domesticReturnTracker.getSnapshot();
    const inFlightLaunchToken = activeLaunchTokenRef.current;
    if (inFlightLaunchToken !== undefined) {
      dismissedLaunchTokenRef.current = inFlightLaunchToken;
      setDismissedLaunchToken(inFlightLaunchToken);
      domesticReturnTracker.hidePanel({ keepPending: true });
      return;
    }
    const keepPending = Boolean(
      tracked &&
      tracked.apiOrigin === domesticOrigin &&
      tracked.accountId === accountId &&
      getDomesticCheckoutDriver(tracked.method).keepPendingOnPanelHide &&
      (tracked.phase === 'waiting' ||
        tracked.phase === 'checking' ||
        (getDomesticCheckoutDriver(tracked.method).persistPendingReturn &&
          tracked.phase === 'pending')),
    );
    domesticCheckout.dismiss();
    domesticReturnTracker.hidePanel({ keepPending });
  }

  function runIfCheckoutActive(action: () => void) {
    if (!isCheckoutActiveRef.current) return;
    action();
  }

  function checkTrackedDomesticReturn() {
    domesticReturnTracker.checkNow({
      cloud,
      onOutcome: (outcome) => showDomesticReturnOutcomeFeedback(outcome, { cloud, t, toast }),
    });
  }

  async function signInInPlace(plan?: CloudPlanSummary, options?: { restoreAfter?: boolean }) {
    if (authFlow !== 'idle' || account.isBusy) return;
    const planId = plan?.id ?? selectedPlan?.id;
    const nextRequest: SubscriptionSheetRequest = sheet.request
      ? { ...sheet.request, ...(planId ? { planId } : {}) }
      : { source: 'settings', ...(planId ? { planId } : {}) };
    if (planId && sheet.request) {
      setSelectedPlanState({ request: sheet.request, id: planId });
    }
    const returnHref = rememberSubscriptionLoginReturn(SUBSCRIPTION_ROUTE_PATH, nextRequest);
    rememberAccountReturnTo(returnHref);
    pendingPostSignInRestoreRef.current = Boolean(options?.restoreAfter);
    setAuthFlow('signing_in');
    try {
      const stayedSignedIn = await accountModule.signIn();
      if (stayedSignedIn) {
        clearSubscriptionLoginReturn();
        setAuthFlow('syncing');
        return;
      }
      const latest = accountModule.getState();
      if ((latest.isSignedIn && !latest.isEnterprise) || latest.isBusy) {
        setAuthFlow('syncing');
      } else {
        clearSubscriptionLoginReturn();
        pendingPostSignInRestoreRef.current = false;
        setAuthFlow('idle');
      }
    } catch (error) {
      clearSubscriptionLoginReturn();
      pendingPostSignInRestoreRef.current = false;
      setAuthFlow('idle');
      reportAccountError(error, 'account.signIn');
    }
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
      isSignedIn && !requiresSignIn && domesticOrigin && accountId
        ? JSON.stringify([domesticOrigin, accountId])
        : undefined;
    const sharedActions = {
      checkoutScopeKey,
      region: resolution.region,
      storeChannel,
      isPrimaryBusy:
        kind === 'submitting' ||
        isBackgroundCheckingDomestic ||
        isLaunchDismissed ||
        effectiveAuthFlow === 'signing_in',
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
        requiresSignIn: true,
        allowPlanPriceFallback: storeChannel !== 'app_store',
        isBillingLoading: isGuestLoading || effectiveAuthFlow === 'syncing',
        isPrimaryDisabled: isGuestLoading || effectiveAuthFlow !== 'idle',
        legalFootnote: storeChannel ? t('cloud.billing.managePlatformNote') : undefined,
        storeDescription: storeChannel === 'app_store' ? storeProduct?.description : undefined,
        onPrimaryAction: (selected) => {
          void signInInPlace(selected ?? plan);
        },
        onRestore: supportsRestore
          ? () => {
              void signInInPlace(plan, { restoreAfter: true });
            }
          : undefined,
      };
    }
    if (requiresSignIn) {
      return {
        ...sharedActions,
        requiresSignIn,
        isBillingLoading: effectiveAuthFlow === 'syncing',
        primaryCtaLabel: t('account.login.reSignIn'),
        unavailableNotice: t(
          unavailableReason === 'legacy_session'
            ? 'cloud.billing.legacySession'
            : 'cloud.billing.errorReauthRequired',
        ),
        onPrimaryAction: (selected) => {
          void signInInPlace(selected ?? plan);
        },
      };
    }

    let checkoutPanel: SubscriptionSheetActionProps['checkoutPanel'];
    if (domesticView) {
      const driver = getDomesticCheckoutDriver(domesticView.method);
      const canStartMethod = canStartDomesticMethod(domesticView.method);
      const canCheckMethod = canCheckDomesticReturn(domesticView.method);
      const price =
        domesticView.type !== 'loading'
          ? summary.availablePaidPlans.find((item) => item.id === domesticView.selection.planId)
              ?.subscription_price
          : undefined;
      const intervalLabel = price
        ? formatSubscriptionPrice(price, i18n.resolvedLanguage ?? i18n.language, t).intervalLabel
        : undefined;
      const clearPendingLaunch = () => {
        if (driver.keepPendingOnPanelHide) {
          activeLaunchTokenRef.current = undefined;
          dismissedLaunchTokenRef.current = undefined;
          setDismissedLaunchToken(undefined);
        }
      };
      const footer =
        domesticView.type === 'quote' ? (
          <DomesticQuoteFooter
            busy={domesticCheckout.busy}
            canConfirm={canStartMethod && !summary.isSubscribed}
            method={domesticView.method}
            onConfirm={(accepted) =>
              runIfCheckoutActive(() => {
                if (driver.keepPendingOnPanelHide) activeLaunchTokenRef.current = undefined;
                domesticCheckout.submit(accepted);
              })
            }
            quote={domesticView.quote}
          />
        ) : domesticView.type === 'resume' ? (
          <DomesticResumeFooter
            busy={domesticCheckout.busy}
            canConfirm={canStartMethod && !summary.isSubscribed}
            method={domesticView.method}
            onConfirm={() =>
              runIfCheckoutActive(() => {
                if (driver.keepPendingOnPanelHide) activeLaunchTokenRef.current = undefined;
                domesticCheckout.submit(true);
              })
            }
          />
        ) : domesticView.type === 'awaiting_return' && activeTrackedReturn ? (
          <DomesticAwaitingReturnFooter
            busy={activeTrackedReturn.phase === 'checking' || domesticCheckout.busy}
            canConfirm={canCheckMethod && !summary.isSubscribed}
            method={domesticView.method}
            onCheckStatus={() => runIfCheckoutActive(checkTrackedDomesticReturn)}
            onReopenApp={
              canStartMethod &&
              !activeTrackedReturn.verificationPending &&
              driver.isAwaitingPayment(activeTrackedReturn.purchase)
                ? () =>
                    runIfCheckoutActive(() => {
                      clearPendingLaunch();
                      domesticCheckout.reopen({
                        method: domesticView.method,
                        purchase: activeTrackedReturn.purchase,
                        selection: domesticView.selection,
                      });
                    })
                : undefined
            }
          />
        ) : undefined;
      checkoutPanel = {
        title: t(driver.channelLabelKey),
        onDismiss: dismissDomesticPanel,
        body: <DomesticCheckoutPanel intervalLabel={intervalLabel} view={domesticView} />,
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

    const serverPending = resolvePlanPendingPurchase(plan);
    const pendingResumeMethod: DomesticCheckoutMethod | 'alipay_web' | undefined = serverPending
      ? serverPending.method === 'wechat_app'
        ? canStartDomesticMethod('wechat_app')
          ? 'wechat_app'
          : undefined
        : serverPending.method === 'alipay_app'
          ? canStartDomesticMethod('alipay_app')
            ? 'alipay_app'
            : availableBillingMethods.has('alipay_web')
              ? 'alipay_web'
              : undefined
          : undefined
      : undefined;
    const canCancelPendingDomestic = Boolean(
      serverPending &&
      isDomesticCheckoutMethod(serverPending.method) &&
      getDomesticCheckoutDriver(serverPending.method).getEndpoints(cloud).cancelPurchase,
    );
    const isSwitchingFromPending = Boolean(
      pendingResumeMethod !== 'alipay_web' &&
      canCancelPendingDomestic &&
      isDomesticCheckoutMethod(effectivePrimaryMethod) &&
      serverPending?.method !== effectivePrimaryMethod &&
      canStartDomesticMethod(effectivePrimaryMethod),
    );
    const planMethod = isSwitchingFromPending
      ? effectivePrimaryMethod
      : (pendingResumeMethod ?? effectivePrimaryMethod);
    const planSurface = planMethod ? cloudBillingMethodSurface(planMethod) : primarySurface;
    const hasPendingPurchase = Boolean(pendingResumeMethod);
    const isResumingSameChannel = Boolean(
      pendingResumeMethod && !isSwitchingFromPending && planMethod === pendingResumeMethod,
    );
    const planUnavailable =
      planSurface === 'web' && plan?.purchase_available === false && !hasPendingPurchase;
    const supportsPlanIntroOffer =
      Platform.OS === 'android' &&
      supportsDomesticNativePay &&
      !storeChannel &&
      resolution.region === 'cn' &&
      (planMethod === 'alipay_app' || planMethod === 'alipay_web' || planMethod === 'wechat_app');
    const introOffer =
      supportsPlanIntroOffer &&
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
    const isBillingLoading =
      unavailableReason === 'loading' || loadingStoreProduct || effectiveAuthFlow === 'syncing';
    const isPrimaryDisabled =
      !resolution.canPurchase ||
      Boolean(cloudState.accountIssue) ||
      planUnavailable ||
      !plan ||
      (isDomesticCheckoutMethod(planMethod) && !canStartDomesticMethod(planMethod)) ||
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
      planSurface === 'native' &&
      hasSecondaryWebCheckoutMethod &&
      !cloudState.accountIssue &&
      cloud.createWebCheckout &&
      plan &&
      plan.purchase_available !== false
        ? plan.id
        : undefined;
    const domesticPaymentOptions =
      pendingResumeMethod !== 'alipay_web' && availableDomesticMethods.length > 0
        ? availableDomesticMethods.map((method) => ({
            id: method,
            label: t(getDomesticCheckoutDriver(method).channelLabelKey),
          }))
        : undefined;
    const canResumePendingOrder = isResumingSameChannel && !isPrimaryDisabled;
    const hasSwitchablePendingOrder = isSwitchingFromPending && !isPrimaryDisabled;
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
        ? isDomesticCheckoutMethod(planMethod)
          ? t(getDomesticCheckoutDriver(planMethod).i18n.resumeNotice)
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
      ...(hasSwitchablePendingOrder && { hasSwitchablePendingOrder }),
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
          : planMethod === 'alipay_web'
            ? () => {
                void runBillingAction('submitting', () =>
                  createCheckoutAdapter().startWebCheckout({ planId: plan.id }),
                );
              }
            : isDomesticCheckoutMethod(planMethod)
              ? () => beginDomesticCheckout(planMethod, plan)
              : () => {
                  void runBillingAction('submitting', () =>
                    createCheckoutAdapter().startPurchase({
                      planId: plan?.id,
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
    if (!(sheet.open && canPresent && request && pathname === '/subscription')) {
      publishSubscriptionPage(undefined);
      return;
    }
    const storePriceByPlanId: Record<string, SubscriptionH5StorePrice> | undefined =
      h5Url && storeProducts
        ? Object.fromEntries(
            Object.entries(storeProducts.byPlanId).map(([planId, product]) => [
              planId,
              {
                priceLabel: formatStoreBillingPeriod(product.billingPeriod, product.displayPrice, t)
                  .combinedLabel,
                ...(product.description ? { description: product.description } : {}),
              },
            ]),
          )
        : undefined;
    const justSubscribed = Boolean(h5Url && summary.isSubscribed && nextSawSignedInUnsubscribed);
    publishSubscriptionPage({
      actionProps: resolveActions(summary.isSubscribed ? summary.activePlan : selectedPlan),
      ...(h5Url ? { h5Url } : {}),
      isSignedIn,
      justSubscribed,
      ...(justSubscribed && adoptedModelName ? { adoptedModelName } : {}),
      onSelectPlan: (id) => setSelectedPlanState({ request, id }),
      request,
      selectedPlanId: selectedPlan?.id,
      ...(storePriceByPlanId ? { storePriceByPlanId } : {}),
      summary,
    });
  });
  useLayoutEffect(() => {
    publishPage();
  });
  useLayoutEffect(() => () => publishSubscriptionPage(undefined), []);
  useLayoutEffect(
    () => () => {
      const tracked = domesticReturnTracker.getSnapshot();
      const keepPending = Boolean(
        tracked && getDomesticCheckoutDriver(tracked.method).keepPendingOnPanelHide,
      );
      domesticReturnTracker.hidePanel({ keepPending });
    },
    [domesticReturnTracker, sheet.request],
  );

  return null;
}
