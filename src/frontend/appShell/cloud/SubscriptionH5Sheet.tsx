import { ContentState, WebSurface } from '@cherrystudio/ui/components';
import {
  ContentStack,
  PageContainer,
  StateRegion,
  useEmbeddedViewport,
} from '@cherrystudio/ui/layout';
import { loggerService } from '@logger';
import { useEffect, useEffectEvent, useMemo, useRef, useState } from 'react';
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
  SubscriptionCheckoutSheet,
  SubscriptionSheet,
  type SubscriptionSheetProps,
  usePresentedCheckout,
} from './SubscriptionSheet';

const logger = loggerService.withContext('SubscriptionH5Sheet');

export type SubscriptionH5SheetProps = SubscriptionSheetProps & {
  h5Url: string;
  isSignedIn: boolean;
  justSubscribed?: boolean;
  adoptedModelName?: string;
  onStartChat?: () => void;
  storePriceByPlanId?: Readonly<Record<string, SubscriptionH5StorePrice>>;
  readyTimeoutMs?: number;
};

type H5Phase = 'loading' | 'ready' | 'fallback';

export function SubscriptionH5Sheet({
  h5Url,
  isSignedIn,
  justSubscribed,
  adoptedModelName,
  onStartChat,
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

  const { availablePaidPlans, featuredAvailablePlan } = summary;
  const selectedPlan =
    availablePaidPlans.find((plan) => plan.id === (controlledPlanId ?? entry.planId)) ??
    featuredAvailablePlan ??
    availablePaidPlans[0];
  const actionProps = useMemo(
    () => (typeof providedActions === 'function' ? providedActions(selectedPlan) : providedActions),
    [providedActions, selectedPlan],
  );

  const checkoutSheet = usePresentedCheckout(request, actionProps);
  const { isCheckoutPresented } = checkoutSheet;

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
        justSubscribed,
        adoptedModelName,
        storePriceByPlanId,
      }),
    [
      actionProps,
      adoptedModelName,
      isSignedIn,
      justSubscribed,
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

  const onReadyTimeout = useEffectEvent(() => fallbackToNative('ready_timeout', readyTimeoutMs));

  useEffect(() => {
    if (phase !== 'loading') return;
    const timer = setTimeout(onReadyTimeout, readyTimeoutMs);
    return () => clearTimeout(timer);
  }, [h5Url, phase, readyTimeoutMs]);

  useEffect(() => {
    if (phase !== 'ready') return;
    webViewRef.current?.injectJavaScript(createSubscriptionH5DispatchScript(bridgeState));
  }, [bridgeState, phase]);

  if (phase === 'fallback') {
    return <SubscriptionSheet {...sheetProps} />;
  }

  const allowanceCurrency = summary.planAllowanceGroups.some((group) => group.kind === 'CNY')
    ? 'CNY'
    : summary.planAllowanceGroups.some((group) => group.kind === 'USD')
      ? 'USD'
      : selectedPlan?.subscription_price?.currency;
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
        if (phase === 'ready') {
          webViewRef.current?.injectJavaScript(createSubscriptionH5DispatchScript(bridgeState));
        } else {
          setPhaseState({ url: h5Url, phase: 'ready' });
        }
        break;
      case 'select_plan':
        if (isCheckoutPresented) return;
        if (!availablePaidPlans.some((plan) => plan.id === command.planId)) return;
        if (controlledPlanId === undefined) setEntry({ ...entry, planId: command.planId });
        onSelectPlan?.(command.planId);
        break;
      case 'sign_in': {
        if (
          isCheckoutPresented ||
          actionsBusy ||
          actionProps?.isBillingLoading ||
          bridgeState.primaryActionMode !== 'sign_in' ||
          !actionProps?.onPrimaryAction
        ) {
          return;
        }
        const requestedPlan = command.planId
          ? availablePaidPlans.find((plan) => plan.id === command.planId)
          : undefined;
        if (requestedPlan) {
          if (controlledPlanId === undefined) setEntry({ ...entry, planId: requestedPlan.id });
          onSelectPlan?.(requestedPlan.id);
        }
        actionProps.onPrimaryAction(requestedPlan ?? selectedPlan);
        break;
      }
      case 'subscribe': {
        if (
          isCheckoutPresented ||
          actionsBusy ||
          actionProps?.isBillingLoading ||
          actionProps?.isPrimaryDisabled ||
          bridgeState.primaryActionMode !== 'subscribe' ||
          !actionProps?.onPrimaryAction
        ) {
          return;
        }
        if (bridgeState.requiresAgreement && !command.agreed) return;
        const requestedPlan = command.planId
          ? availablePaidPlans.find((plan) => plan.id === command.planId)
          : undefined;
        actionProps.onPrimaryAction(requestedPlan ?? selectedPlan);
        break;
      }
      case 'retry_store':
        if (
          isCheckoutPresented ||
          actionsBusy ||
          bridgeState.primaryActionMode !== 'retry_store' ||
          !actionProps?.onPrimaryAction
        ) {
          return;
        }
        actionProps.onPrimaryAction(selectedPlan);
        break;
      case 'manage':
        if (
          isCheckoutPresented ||
          actionsBusy ||
          actionProps?.isPrimaryDisabled ||
          bridgeState.primaryActionMode !== 'manage' ||
          !actionProps?.onPrimaryAction
        ) {
          return;
        }
        actionProps.onPrimaryAction(selectedPlan);
        break;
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
      case 'start_chat':
        (onStartChat ?? onClose)();
        break;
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

      <SubscriptionCheckoutSheet checkout={checkoutSheet} />
    </PageContainer>
  );
}
