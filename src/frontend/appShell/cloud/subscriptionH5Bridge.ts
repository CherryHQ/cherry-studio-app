import * as z from 'zod';

import type { Translate, LocaleFormat } from '@/frontend/i18n';
import { safeParseJson } from '@/shared/utils/safeParseJson';

import { formatSubscriptionPrice } from './cloudQuotaFormatting';
import type { CloudPlanSummary, CloudSubscriptionSummary } from './cloudSubscriptionSummary';
import type {
  SubscriptionPaymentMethodId,
  SubscriptionPaymentMethodOption,
  SubscriptionSheetActionProps,
} from './SubscriptionSheet';
import type { SubscriptionSheetRequest } from './subscriptionSheetStore';

export const SUBSCRIPTION_H5_BRIDGE_VERSION = 1 as const;
export const SUBSCRIPTION_H5_READY_TIMEOUT_MS = 4_000;

export type SubscriptionH5PrimaryActionMode =
  | 'subscribe'
  | 'sign_in'
  | 'manage'
  | 'retry_store'
  | 'disabled';

export type SubscriptionH5LegalLinkKind = 'terms' | 'quota_details';

export type SubscriptionH5SafeArea = Readonly<{
  top: number;
  right: number;
  bottom: number;
  left: number;
}>;

export type SubscriptionH5StorePrice = Readonly<{
  priceLabel: string;
  description?: string;
}>;

export type SubscriptionH5PlanSnapshot = Readonly<{
  id: string;
  displayName: string;
  priceLabel?: string;
  offerBadge?: string;
  storeDescription?: string;
  canPurchase: boolean;
}>;

export type SubscriptionH5State = Readonly<{
  version: typeof SUBSCRIPTION_H5_BRIDGE_VERSION;
  locale: string;
  theme: 'light' | 'dark';
  platform: 'ios' | 'android';
  region?: string;
  safeArea: SubscriptionH5SafeArea;
  isSignedIn: boolean;
  isSubscribed: boolean;
  justSubscribed: boolean;
  adoptedModelName?: string;
  activePlanId?: string;
  activeExpiresAt?: string;
  plans: readonly SubscriptionH5PlanSnapshot[];
  selectedPlanId?: string;
  paymentMethods?: readonly SubscriptionPaymentMethodOption[];
  selectedPaymentMethod?: SubscriptionPaymentMethodId;
  contextualModelName?: string;
  primaryActionMode: SubscriptionH5PrimaryActionMode;
  primaryCtaLabel?: string;
  isLoading: boolean;
  isPrimaryBusy: boolean;
  isRestoreBusy: boolean;
  requiresAgreement: boolean;
  canResumePendingOrder: boolean;
  supportsRestore: boolean;
  supportsWebCheckout: boolean;
  unavailableNotice?: string;
  legalFootnote?: string;
}>;

const PlanIdSchema = z.string().trim().min(1).max(128);
const PaymentMethodSchema = z.enum(['alipay_app', 'wechat_app']);

export const SubscriptionH5CommandSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('ready') }),
  z.object({ type: z.literal('select_plan'), planId: PlanIdSchema }),
  z.object({
    type: z.literal('select_payment_method'),
    paymentMethod: PaymentMethodSchema,
  }),
  z.object({ type: z.literal('sign_in'), planId: PlanIdSchema.optional() }),
  z.object({
    type: z.literal('subscribe'),
    planId: PlanIdSchema.optional(),
    paymentMethod: PaymentMethodSchema.optional(),
    agreed: z.boolean(),
  }),
  z.object({ type: z.literal('retry_store') }),
  z.object({ type: z.literal('restore') }),
  z.object({ type: z.literal('manage') }),
  z.object({ type: z.literal('open_web_checkout') }),
  z.object({
    type: z.literal('open_legal_link'),
    kind: z.enum(['terms', 'quota_details']),
  }),
  z.object({ type: z.literal('start_chat') }),
  z.object({ type: z.literal('close') }),
]);

export type SubscriptionH5Command = z.infer<typeof SubscriptionH5CommandSchema>;

export function parseSubscriptionH5Command(raw: string): SubscriptionH5Command | undefined {
  const parsed = safeParseJson(raw);
  if (!parsed.ok) return undefined;
  const command = SubscriptionH5CommandSchema.safeParse(parsed.value);
  return command.success ? command.data : undefined;
}

export function resolveSubscriptionH5PrimaryActionMode({
  isSignedIn,
  isSubscribed,
  actionProps,
}: {
  isSignedIn: boolean;
  isSubscribed: boolean;
  actionProps?: SubscriptionSheetActionProps;
}): SubscriptionH5PrimaryActionMode {
  if (!isSignedIn || actionProps?.requiresSignIn) return 'sign_in';
  if (actionProps?.canRetryStoreProducts) return 'retry_store';
  if (isSubscribed) return 'manage';
  if (
    !actionProps?.onPrimaryAction ||
    actionProps.isPrimaryDisabled ||
    actionProps.isBillingLoading
  ) {
    return 'disabled';
  }
  return 'subscribe';
}

export function buildSubscriptionH5State({
  summary,
  actionProps,
  selectedPlan,
  request,
  language,
  format,
  t,
  theme,
  platform,
  safeArea,
  isSignedIn,
  justSubscribed = false,
  adoptedModelName,
  storePriceByPlanId,
}: {
  summary: CloudSubscriptionSummary;
  actionProps?: SubscriptionSheetActionProps;
  selectedPlan?: CloudPlanSummary;
  request: SubscriptionSheetRequest | null;
  language: string;
  format: LocaleFormat;
  t: Translate;
  theme: 'light' | 'dark';
  platform: 'ios' | 'android';
  safeArea: SubscriptionH5SafeArea;
  isSignedIn: boolean;
  justSubscribed?: boolean;
  adoptedModelName?: string;
  storePriceByPlanId?: Readonly<Record<string, SubscriptionH5StorePrice>>;
}): SubscriptionH5State {
  const allowPlanFallback =
    !actionProps?.storeChannel || Boolean(actionProps.allowPlanPriceFallback);
  const plans: SubscriptionH5PlanSnapshot[] = summary.availablePaidPlans.map((plan) => {
    const isSelected = plan.id === selectedPlan?.id;
    const storeEntry =
      storePriceByPlanId && Object.hasOwn(storePriceByPlanId, plan.id)
        ? storePriceByPlanId[plan.id]
        : undefined;
    const fallbackPrice =
      allowPlanFallback && plan.subscription_price
        ? formatSubscriptionPrice(plan.subscription_price, format, t).combinedLabel
        : undefined;
    const priceLabel = isSelected
      ? actionProps?.isBillingLoading
        ? undefined
        : (actionProps?.priceOverrideLabel ?? storeEntry?.priceLabel ?? fallbackPrice)
      : (storeEntry?.priceLabel ?? fallbackPrice);
    const storeDescription = isSelected
      ? (actionProps?.storeDescription ?? storeEntry?.description)
      : storeEntry?.description;
    return {
      id: plan.id,
      displayName: plan.display_name,
      ...(priceLabel ? { priceLabel } : {}),
      ...(isSelected && actionProps?.offerBadge ? { offerBadge: actionProps.offerBadge } : {}),
      ...(storeDescription ? { storeDescription } : {}),
      canPurchase:
        plan.purchase_available !== false ||
        (isSelected &&
          Boolean(actionProps?.canResumePendingOrder || actionProps?.hasSwitchablePendingOrder)),
    };
  });

  const primaryActionMode = resolveSubscriptionH5PrimaryActionMode({
    isSignedIn,
    isSubscribed: summary.isSubscribed,
    actionProps,
  });
  const requiresAgreement =
    primaryActionMode === 'subscribe' && !actionProps?.canResumePendingOrder;

  return {
    version: SUBSCRIPTION_H5_BRIDGE_VERSION,
    locale: language,
    theme,
    platform,
    ...(actionProps?.region ? { region: actionProps.region } : {}),
    safeArea,
    isSignedIn,
    isSubscribed: summary.isSubscribed,
    justSubscribed: Boolean(justSubscribed),
    ...(adoptedModelName ? { adoptedModelName } : {}),
    ...(summary.activePlan?.id ? { activePlanId: summary.activePlan.id } : {}),
    ...(summary.activeExpiresAt ? { activeExpiresAt: summary.activeExpiresAt } : {}),
    plans,
    ...(selectedPlan?.id ? { selectedPlanId: selectedPlan.id } : {}),
    ...(actionProps?.paymentMethods && actionProps.paymentMethods.length > 0
      ? {
          paymentMethods: actionProps.paymentMethods,
          selectedPaymentMethod:
            actionProps.selectedPaymentMethod ?? actionProps.paymentMethods[0].id,
        }
      : {}),
    ...(request?.modelName ? { contextualModelName: request.modelName } : {}),
    primaryActionMode,
    ...(actionProps?.primaryCtaLabel ? { primaryCtaLabel: actionProps.primaryCtaLabel } : {}),
    isLoading: Boolean(actionProps?.isBillingLoading),
    isPrimaryBusy: Boolean(actionProps?.isPrimaryBusy),
    isRestoreBusy: Boolean(actionProps?.isRestoreBusy),
    requiresAgreement,
    canResumePendingOrder: Boolean(actionProps?.canResumePendingOrder),
    supportsRestore: Boolean(actionProps?.onRestore),
    supportsWebCheckout: Boolean(actionProps?.onWebCheckout),
    ...(actionProps?.unavailableNotice ? { unavailableNotice: actionProps.unavailableNotice } : {}),
    ...(actionProps?.legalFootnote ? { legalFootnote: actionProps.legalFootnote } : {}),
  };
}

/**
 * Injected before the H5 document runs so `window.CherrySubscriptionBridge` is
 * immediately available for the `ready` handshake and state subscriptions.
 */
export const SUBSCRIPTION_H5_BOOTSTRAP_SCRIPT = `
(function () {
  if (window.CherrySubscriptionBridge && window.CherrySubscriptionBridge.version === ${SUBSCRIPTION_H5_BRIDGE_VERSION}) {
    return;
  }
  var currentState = null;
  var listeners = [];
  window.CherrySubscriptionBridge = {
    version: ${SUBSCRIPTION_H5_BRIDGE_VERSION},
    getState: function () {
      return currentState;
    },
    subscribe: function (listener) {
      if (typeof listener !== 'function') return function () {};
      listeners.push(listener);
      if (currentState !== null) {
        try { listener(currentState); } catch (e) {}
      }
      return function () {
        var idx = listeners.indexOf(listener);
        if (idx >= 0) listeners.splice(idx, 1);
      };
    },
    send: function (command) {
      if (window.ReactNativeWebView && typeof window.ReactNativeWebView.postMessage === 'function') {
        window.ReactNativeWebView.postMessage(JSON.stringify(command));
      }
    },
    __receiveState: function (nextState) {
      currentState = nextState;
      for (var i = 0; i < listeners.length; i++) {
        try { listeners[i](nextState); } catch (e) {}
      }
    }
  };
})();
true;
`;

function serializeForScript(value: unknown): string {
  return JSON.stringify(value)
    .replaceAll('<', '\\u003c')
    .replaceAll('>', '\\u003e')
    .replaceAll('&', '\\u0026')
    .replaceAll('\u2028', '\\u2028')
    .replaceAll('\u2029', '\\u2029');
}

export function createSubscriptionH5DispatchScript(state: SubscriptionH5State): string {
  return `window.CherrySubscriptionBridge && window.CherrySubscriptionBridge.__receiveState(${serializeForScript(state)}); true;`;
}
