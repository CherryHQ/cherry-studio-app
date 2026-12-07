import { Button, SelectionIndicator } from '@cherrystudio/ui/components';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, Text, View } from 'react-native';

import { openExternalUrl } from '@/frontend/utils/openExternalUrl';
import type { CloudAlipayQuote } from '@/shared/contracts/cloud';

import {
  type AlipayCheckoutOutcome,
  formatCnyFen,
  hasValidAlipayAgreements,
} from './alipayCheckoutController';
import type { AlipayCheckoutView } from './useAlipayCheckout';

const OUTCOME_KEYS = {
  agreements_required: 'cloud.alipay.agreementsUnavailable',
  awaiting_return: 'cloud.alipay.awaitingPayment',
  awaiting_payment: 'cloud.alipay.awaitingPayment',
  alipay_not_installed: 'cloud.alipay.appUnavailable',
  link_unavailable_web_continue: 'cloud.alipay.linkUnavailable',
  link_expired: 'cloud.alipay.linkExpired',
  confirming: 'cloud.alipay.confirming',
  confirming_timeout: 'cloud.alipay.confirmingTimeout',
  paid: 'cloud.billing.purchaseSuccess',
  already_active: 'cloud.alipay.subscriptionAlreadyActive',
  terminal: 'cloud.alipay.orderClosed',
  exception: 'cloud.alipay.orderException',
  quote_expired: 'cloud.alipay.quoteExpired',
  contact_required: 'cloud.alipay.contactRequired',
  channel_mismatch: 'cloud.alipay.channelMismatch',
  not_found: 'cloud.alipay.orderNotFound',
  create_unknown: 'cloud.alipay.createUnknown',
  unavailable: 'cloud.billing.errorServiceUnavailable',
} as const satisfies Record<AlipayCheckoutOutcome['status'], string>;

function AlipayQuoteForm({
  quote,
  planTitle,
  busy,
  canConfirm,
  onConfirm,
  onDismiss,
}: {
  quote: CloudAlipayQuote;
  planTitle: string;
  busy: boolean;
  canConfirm: boolean;
  onConfirm: (accepted: boolean) => void;
  onDismiss: () => void;
}) {
  const { t } = useTranslation();
  const [acceptedQuote, setAcceptedQuote] = useState<CloudAlipayQuote>();
  const accepted = acceptedQuote === quote;
  const { service_terms_url, renewal_terms_url } = quote.agreement_documents ?? {};
  const hasAgreements = hasValidAlipayAgreements(quote);

  return (
    <View className="gap-2.5">
      <View className="gap-1 rounded-2xl border border-border bg-card p-3">
        <Text accessibilityRole="header" className="text-base font-semibold text-foreground">
          {planTitle}
        </Text>
        <Text className="text-sm text-foreground tabular-nums">
          {t('cloud.alipay.firstCycle', { price: formatCnyFen(quote.first_cycle_amount_fen) })}
        </Text>
        <Text className="text-sm text-muted-foreground tabular-nums">
          {t('cloud.alipay.renewal', { price: formatCnyFen(quote.recurring_amount_fen) })}
        </Text>
      </View>
      {hasAgreements && service_terms_url && renewal_terms_url ? (
        <>
          <View className="flex-row flex-wrap gap-1">
            <Button
              accessibilityRole="link"
              onPress={() => void openExternalUrl(service_terms_url)}
              size="sm"
              variant="link"
            >
              {t('cloud.alipay.serviceTerms')}
            </Button>
            <Button
              accessibilityRole="link"
              onPress={() => void openExternalUrl(renewal_terms_url)}
              size="sm"
              variant="link"
            >
              {t('cloud.alipay.renewalTerms')}
            </Button>
          </View>
          <Pressable
            accessibilityRole="checkbox"
            accessibilityState={{ checked: accepted, disabled: busy }}
            className="min-h-11 flex-row items-center gap-2 px-1"
            disabled={busy}
            onPress={() => setAcceptedQuote(accepted ? undefined : quote)}
            testID="alipay-checkout-consent"
          >
            <SelectionIndicator control="checkbox" disabled={busy} selected={accepted} />
            <Text className="flex-1 text-sm text-foreground">{t('cloud.alipay.consent')}</Text>
          </Pressable>
        </>
      ) : (
        <Text accessibilityLiveRegion="polite" className="text-sm text-muted-foreground">
          {t('cloud.alipay.agreementsUnavailable')}
        </Text>
      )}
      <Button
        disabled={busy || !canConfirm || !accepted || !hasAgreements}
        loading={busy}
        onPress={() => onConfirm(accepted)}
        shape="pill"
        size="lg"
        testID="alipay-checkout-confirm"
      >
        {t('cloud.alipay.confirmAndPay')}
      </Button>
      <Button disabled={busy} onPress={onDismiss} size="sm" variant="ghost">
        {t('common.back')}
      </Button>
    </View>
  );
}

export function AlipayCheckoutPanel({
  view,
  busy,
  canConfirm,
  canContinueOnWeb,
  errorLabel,
  webContinueErrorLabel,
  onConfirm,
  onPurchaseAction,
  onOpenAccountCenter,
  onContinueOnWeb,
  onRetryQuote,
  onSignIn,
  onDismiss,
}: {
  view: AlipayCheckoutView;
  busy: boolean;
  canConfirm: boolean;
  canContinueOnWeb: boolean;
  errorLabel?: string;
  webContinueErrorLabel?: string;
  onConfirm: (accepted: boolean) => void;
  onPurchaseAction: (action: 'check' | 'open' | 'refresh' | 'cancel', purchaseId?: string) => void;
  onOpenAccountCenter: () => void;
  onContinueOnWeb: () => void;
  onRetryQuote: () => void;
  onSignIn?: () => void;
  onDismiss: () => void;
}) {
  const { t } = useTranslation();
  if (view.type === 'loading') {
    return (
      <Text accessibilityLiveRegion="polite" className="p-3 text-center text-muted-foreground">
        {t('cloud.alipay.loadingQuote')}
      </Text>
    );
  }

  if (view.type === 'quote') {
    return (
      <AlipayQuoteForm
        busy={busy}
        canConfirm={canConfirm}
        onConfirm={onConfirm}
        onDismiss={onDismiss}
        planTitle={view.selection.planTitle}
        quote={view.quote}
      />
    );
  }

  const { outcome } = view;
  const { status, purchaseId } = outcome;
  const canCheck =
    purchaseId &&
    !['paid', 'already_active', 'terminal', 'not_found', 'channel_mismatch'].includes(status);
  const showWebContinuation =
    canContinueOnWeb &&
    (status === 'alipay_not_installed' ||
      status === 'link_unavailable_web_continue' ||
      outcome.canContinueOnWeb);
  const showAccountCenter =
    status === 'contact_required' ||
    status === 'paid' ||
    status === 'already_active' ||
    outcome.supportRequired ||
    Boolean(webContinueErrorLabel);
  const message =
    errorLabel ??
    (status === 'already_active' && outcome.reason !== 'entitlement_active'
      ? t('cloud.alipay.subscriptionActiveOrConfirming')
      : t(OUTCOME_KEYS[status]));

  return (
    <View className="gap-2.5 rounded-2xl border border-border bg-card p-3">
      <Text accessibilityLiveRegion="polite" className="text-sm font-medium text-foreground">
        {message}
      </Text>
      {outcome.isPolling && status !== 'confirming' ? (
        <Text className="text-sm text-muted-foreground">{t('cloud.alipay.confirming')}</Text>
      ) : null}
      {outcome.supportRequired && purchaseId ? (
        <Text className="text-sm text-muted-foreground" selectable>
          {t('cloud.alipay.supportOrder', { purchaseId })}
        </Text>
      ) : null}
      {webContinueErrorLabel ? (
        <Text accessibilityLiveRegion="polite" className="text-sm text-destructive">
          {webContinueErrorLabel}
        </Text>
      ) : null}
      {showWebContinuation ? (
        <Text className="text-sm text-muted-foreground">
          {t('cloud.alipay.webContinuationHint')}
        </Text>
      ) : null}
      <View className="flex-row flex-wrap gap-2">
        {onSignIn ? (
          <Button onPress={onSignIn} size="sm">
            {t('account.login.reSignIn')}
          </Button>
        ) : null}
        {!onSignIn && outcome.canOpenAlipay ? (
          <Button
            disabled={busy}
            onPress={() => onPurchaseAction('open', purchaseId)}
            size="sm"
            testID="alipay-checkout-open"
          >
            {t('cloud.alipay.openAlipay')}
          </Button>
        ) : null}
        {!onSignIn && outcome.canRefresh ? (
          <Button disabled={busy} onPress={() => onPurchaseAction('refresh', purchaseId)} size="sm">
            {t('cloud.alipay.refreshLink')}
          </Button>
        ) : null}
        {!onSignIn && canCheck ? (
          <Button
            disabled={busy}
            onPress={() => onPurchaseAction('check', purchaseId)}
            size="sm"
            testID="alipay-checkout-check"
            variant="outline"
          >
            {t('cloud.alipay.checkStatus')}
          </Button>
        ) : null}
        {showWebContinuation ? (
          <Button disabled={busy} onPress={onContinueOnWeb} size="sm" variant="outline">
            {t('cloud.alipay.continueOnWeb')}
          </Button>
        ) : null}
        {showAccountCenter ? (
          <Button disabled={busy} onPress={onOpenAccountCenter} size="sm" variant="outline">
            {t('cloud.alipay.openAccountCenter')}
          </Button>
        ) : null}
        {!onSignIn && outcome.canCancel ? (
          <Button
            disabled={busy && !(status === 'confirming' && outcome.isPolling)}
            onPress={() => onPurchaseAction('cancel', purchaseId)}
            size="sm"
            variant="outline"
          >
            {t('cloud.alipay.cancelOrder')}
          </Button>
        ) : null}
        {view.retryQuote && canConfirm ? (
          <Button disabled={busy} onPress={onRetryQuote} size="sm" variant="outline">
            {t('common.retry')}
          </Button>
        ) : null}
        <Button onPress={onDismiss} size="sm" variant="ghost">
          {t('common.close')}
        </Button>
      </View>
    </View>
  );
}
