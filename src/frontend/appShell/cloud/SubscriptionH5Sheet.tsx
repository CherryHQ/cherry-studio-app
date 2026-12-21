import { ContentState, Order, WebSurface } from '@cherrystudio/ui/components';
import {
  ContentStack,
  PageContainer,
  StateRegion,
  useEmbeddedViewport,
} from '@cherrystudio/ui/layout';
import { loggerService } from '@logger';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Platform } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { WebView, WebViewMessageEvent } from 'react-native-webview';

import { getLegalLinkUrl } from '@/frontend/utils/legalLinks';
import { openExternalUrl } from '@/frontend/utils/openExternalUrl';

import {
  buildSubscriptionH5State,
  createSubscriptionH5DispatchScript,
  parseSubscriptionH5Command,
  SUBSCRIPTION_H5_BOOTSTRAP_SCRIPT,
  SUBSCRIPTION_H5_READY_TIMEOUT_MS,
  type SubscriptionH5StorePrice,
} from './subscriptionH5Bridge';
import { isSameSubscriptionH5Origin } from './subscriptionH5Config';
import {
  SubscriptionSheet,
  type SubscriptionSheetActionProps,
  type SubscriptionSheetProps,
} from './SubscriptionSheet';
import type { SubscriptionSheetRequest } from './subscriptionSheetStore';

const logger = loggerService.withContext('SubscriptionH5Sheet');

export type SubscriptionH5SheetProps = SubscriptionSheetProps & {
  h5Url: string;
  isSignedIn: boolean;
  storePriceByPlanId?: Readonly<Record<string, SubscriptionH5StorePrice>>;
  readyTimeoutMs?: number;
};

type H5Phase = 'loading' | 'ready' | 'fallback';

export function SubscriptionH5Sheet({
  h5Url,
  isSignedIn,
  storePriceByPlanId,
  readyTimeoutMs = SUBSCRIPTION_H5_READY_TIMEOUT_MS,
  ...sheetProps
}: SubscriptionH5SheetProps) {
  const {
    onClose,
    request,
    summary,
    selectedPlanId: controlledPlanId,
    onSelectPlan,
    actionProps: providedActions,
  } = sheetProps;
  const { t, i18n } = useTranslation();
  const { theme } = useEmbeddedViewport();
  const insets = useSafeAreaInsets();
  const webViewRef = useRef<WebView>(null);

  const [entry, setEntry] = useState({ request, planId: request?.planId });
  if (entry.request !== request) {
    setEntry({ request, planId: request?.planId });
  }

  const [phaseState, setPhaseState] = useState<{ url: string; phase: H5Phase }>({
    url: h5Url,
    phase: 'loading',
  });
  if (phaseState.url !== h5Url) {
    setPhaseState({ url: h5Url, phase: 'loading' });
  }
  const phase = phaseState.phase;

  const { activePlan, availablePaidPlans, featuredAvailablePlan, isSubscribed } = summary;
  const selectedPlan =
    availablePaidPlans.find((plan) => plan.id === (controlledPlanId ?? entry.planId)) ??
    featuredAvailablePlan ??
    availablePaidPlans[0];
  const actionPlan = isSubscribed ? activePlan : selectedPlan;
  const actionProps = useMemo(
    () => (typeof providedActions === 'function' ? providedActions(actionPlan) : providedActions),
    [actionPlan, providedActions],
  );

  const checkout = actionProps?.checkoutPanel;
  const checkoutScopeKey = actionProps?.checkoutScopeKey;
  const [checkoutExit, setCheckoutExit] = useState<{
    request: SubscriptionSheetRequest | null;
    scopeKey: string | undefined;
    panel: NonNullable<SubscriptionSheetActionProps['checkoutPanel']>;
    settled: boolean;
  }>();
  const canRetainClosingCheckout = Boolean(
    checkoutExit &&
    !checkoutExit.settled &&
    checkoutExit.request === request &&
    checkoutExit.scopeKey === checkoutScopeKey &&
    !actionProps?.requiresSignIn,
  );
  if (
    checkout &&
    (checkoutExit?.request !== request ||
      checkoutExit.scopeKey !== checkoutScopeKey ||
      checkoutExit.panel !== checkout)
  ) {
    setCheckoutExit({ request, scopeKey: checkoutScopeKey, panel: checkout, settled: false });
  } else if (!checkout && checkoutExit && !canRetainClosingCheckout) {
    setCheckoutExit(undefined);
  }
  const presentedCheckout =
    checkout ?? (canRetainClosingCheckout ? checkoutExit?.panel : undefined);
  const isCheckoutPresented = Boolean(presentedCheckout);
  const dismissedCheckoutRef = useRef<NonNullable<
    SubscriptionSheetActionProps['checkoutPanel']
  > | null>(null);
  const dismissPresentedCheckout = () => {
    if (!presentedCheckout || dismissedCheckoutRef.current === presentedCheckout) return;
    dismissedCheckoutRef.current = presentedCheckout;
    presentedCheckout.onDismiss();
  };

  const language = i18n.resolvedLanguage ?? i18n.language;
  const safeArea = useMemo(
    () => ({
      top: insets.top,
      right: insets.right,
      bottom: insets.bottom,
      left: insets.left,
    }),
    [insets.bottom, insets.left, insets.right, insets.top],
  );
  const bridgeState = useMemo(
    () =>
      buildSubscriptionH5State({
        summary,
        actionProps,
        selectedPlan,
        request,
        language,
        t,
        theme,
        platform: Platform.OS === 'ios' ? 'ios' : 'android',
        safeArea,
        isSignedIn,
        storePriceByPlanId,
      }),
    [
      actionProps,
      isSignedIn,
      language,
      request,
      safeArea,
      selectedPlan,
      storePriceByPlanId,
      summary,
      t,
      theme,
    ],
  );

  const fallbackToNative = (reason: string, detail?: string | number) => {
    if (detail === undefined) {
      logger.warn(`Falling back to native subscription sheet: ${reason}`);
    } else {
      logger.warn(`Falling back to native subscription sheet: ${reason}`, { detail });
    }
    setPhaseState((current) =>
      current.url === h5Url && current.phase !== 'fallback'
        ? { url: h5Url, phase: 'fallback' }
        : current,
    );
  };

  useEffect(() => {
    if (isSubscribed || phase !== 'loading') return;
    const timer = setTimeout(() => {
      logger.warn(`Falling back to native subscription sheet: ready timeout (${readyTimeoutMs}ms)`);
      setPhaseState((current) =>
        current.url === h5Url && current.phase === 'loading'
          ? { url: h5Url, phase: 'fallback' }
          : current,
      );
    }, readyTimeoutMs);
    return () => clearTimeout(timer);
  }, [h5Url, isSubscribed, phase, readyTimeoutMs]);

  useEffect(() => {
    if (isSubscribed || phase !== 'ready') return;
    webViewRef.current?.injectJavaScript(createSubscriptionH5DispatchScript(bridgeState));
  }, [bridgeState, isSubscribed, phase]);

  if (isSubscribed || phase === 'fallback') {
    return <SubscriptionSheet {...sheetProps} />;
  }

  const allowanceCurrency = summary.planAllowanceGroups.some((group) => group.kind === 'CNY')
    ? 'CNY'
    : summary.planAllowanceGroups.some((group) => group.kind === 'USD')
      ? 'USD'
      : actionPlan?.subscription_price?.currency;
  const legalContext = {
    region: actionProps?.region,
    currency: allowanceCurrency,
    language,
  };

  const handleMessage = (event: WebViewMessageEvent) => {
    const command = parseSubscriptionH5Command(event.nativeEvent.data);
    if (!command) return;

    const actionsBusy = Boolean(actionProps?.isPrimaryBusy || actionProps?.isRestoreBusy);
    switch (command.type) {
      case 'ready':
        setPhaseState((current) =>
          current.url === h5Url && current.phase === 'loading'
            ? { url: h5Url, phase: 'ready' }
            : current,
        );
        webViewRef.current?.injectJavaScript(createSubscriptionH5DispatchScript(bridgeState));
        break;
      case 'select_plan':
        if (isCheckoutPresented) return;
        if (!availablePaidPlans.some((plan) => plan.id === command.planId)) return;
        if (controlledPlanId === undefined) setEntry({ ...entry, planId: command.planId });
        onSelectPlan?.(command.planId);
        break;
      case 'subscribe': {
        if (
          isCheckoutPresented ||
          actionsBusy ||
          actionProps?.isBillingLoading ||
          actionProps?.isPrimaryDisabled ||
          !actionProps?.onPrimaryAction
        ) {
          return;
        }
        if (bridgeState.requiresAgreement && !command.agreed) return;
        const requestedPlan = command.planId
          ? availablePaidPlans.find((plan) => plan.id === command.planId)
          : undefined;
        actionProps.onPrimaryAction(requestedPlan ?? actionPlan);
        break;
      }
      case 'restore':
        if (isCheckoutPresented || actionsBusy || !actionProps?.onRestore) return;
        actionProps.onRestore();
        break;
      case 'open_web_checkout':
        if (isCheckoutPresented || actionsBusy || !actionProps?.onWebCheckout) return;
        actionProps.onWebCheckout();
        break;
      case 'open_legal_link': {
        const key = command.kind === 'terms' ? 'subscriptionTerms' : 'subscriptionQuotaDetails';
        void openExternalUrl(getLegalLinkUrl(key, legalContext));
        break;
      }
      case 'close':
        onClose();
        break;
    }
  };

  return (
    <PageContainer flex gutter="none" surface="background">
      <ContentStack pointerEvents={isCheckoutPresented ? 'none' : 'auto'} size="fill">
        <WebSurface
          injectedJavaScript={SUBSCRIPTION_H5_BOOTSTRAP_SCRIPT}
          injectedJavaScriptBeforeContentLoaded={SUBSCRIPTION_H5_BOOTSTRAP_SCRIPT}
          javaScriptCanOpenWindowsAutomatically={false}
          javaScriptEnabled
          onError={(event) => fallbackToNative('webview_error', event.nativeEvent.description)}
          onHttpError={(event) => {
            if (event.nativeEvent.statusCode >= 400) {
              fallbackToNative('http_error', event.nativeEvent.statusCode);
            }
          }}
          onMessage={handleMessage}
          onOpenWindow={() => {}}
          onRenderProcessGone={() => fallbackToNative('render_process_gone')}
          onShouldStartLoadWithRequest={(navRequest) =>
            isSameSubscriptionH5Origin(navRequest.url, h5Url)
          }
          originWhitelist={['https://*', 'http://*']}
          ref={webViewRef}
          setSupportMultipleWindows={false}
          source={{ uri: h5Url }}
          surface="page"
        />
        {phase === 'loading' ? (
          <StateRegion placement="cover" spacing="none" testID="subscription-h5-loading">
            <ContentState.Loading layout="page" />
          </StateRegion>
        ) : null}
      </ContentStack>

      {presentedCheckout ? (
        <Order.Sheet
          closeLabel={t('common.close')}
          footer={presentedCheckout.footer}
          onClose={dismissPresentedCheckout}
          onClosed={() => {
            if (dismissedCheckoutRef.current === presentedCheckout) {
              dismissedCheckoutRef.current = null;
            }
            setCheckoutExit((current) =>
              current?.panel === presentedCheckout ? { ...current, settled: true } : current,
            );
          }}
          onDismissStart={dismissPresentedCheckout}
          open={Boolean(checkout)}
          testID="alipay-checkout-sheet"
          title={presentedCheckout.title}
        >
          {presentedCheckout.body}
        </Order.Sheet>
      ) : null}
    </PageContainer>
  );
}
