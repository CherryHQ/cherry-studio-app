import ChevronLeftIcon from '@cherrystudio/app-icons/icons/chevron-left';
import { Button, Image, SelectionIndicator } from '@cherrystudio/ui/components';
import { useState } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import { Pressable, Text, View } from 'react-native';

import { getAppLogo } from '@/frontend/appShell/branding';
import { getPrivacyPolicyUrl } from '@/frontend/appShell/privacy';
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
  intervalLabel,
}: {
  quote: CloudAlipayQuote;
  planTitle: string;
  intervalLabel?: string;
}) {
  const { t } = useTranslation();
  const firstCycle = formatCnyFen(quote.first_cycle_amount_fen);
  const details = [
    { label: t('cloud.alipay.firstCycleLabel'), value: firstCycle },
    { label: t('cloud.alipay.renewalLabel'), value: formatCnyFen(quote.recurring_amount_fen) },
    { label: t('cloud.alipay.paymentMethodLabel'), value: t('cloud.billing.channelAlipayApp') },
  ];

  return (
    <>
      <View className="flex-row items-center justify-between gap-3 rounded-2xl border border-border bg-card px-4 py-3">
        <View className="min-w-0 flex-1 flex-row items-center gap-2.5">
          <View className="size-9 shrink-0 overflow-hidden rounded-lg border border-border bg-secondary">
            <Image accessibilityIgnoresInvertColors className="size-full" source={getAppLogo()} />
          </View>
          <View className="min-w-0 flex-1">
            <Text className="font-semibold text-foreground">{planTitle}</Text>
            {intervalLabel ? (
              <Text className="text-xs text-muted-foreground">{intervalLabel}</Text>
            ) : null}
          </View>
        </View>
        <Text className="shrink-0 text-right text-lg font-bold text-foreground tabular-nums">
          {firstCycle}
        </Text>
      </View>
      <View className="rounded-2xl border border-border bg-card">
        {details.map(({ label, value }, index) => (
          <View key={label}>
            {index > 0 ? <View className="h-px bg-border/60" /> : null}
            <View className="flex-row items-center justify-between gap-3 px-4 py-2.5">
              <Text className="shrink text-sm text-muted-foreground">{label}</Text>
              <Text className="shrink text-right text-sm font-medium text-foreground tabular-nums">
                {value}
              </Text>
            </View>
          </View>
        ))}
      </View>
    </>
  );
}

export function AlipayQuoteFooter({
  quote,
  busy,
  canConfirm,
  onConfirm,
}: {
  quote: CloudAlipayQuote;
  busy: boolean;
  canConfirm: boolean;
  onConfirm: (accepted: boolean) => void;
}) {
  const { t, i18n } = useTranslation();
  const [acceptedQuote, setAcceptedQuote] = useState<CloudAlipayQuote>();
  const accepted = acceptedQuote === quote;
  const { service_terms_url, renewal_terms_url } = quote.agreement_documents ?? {};
  const hasAgreements = hasValidAlipayAgreements(quote);
  const canPay = accepted && hasAgreements && canConfirm && !busy;
  const privacyUrl = getPrivacyPolicyUrl(i18n.resolvedLanguage ?? i18n.language);

  return (
    <View className="gap-2.5">
      {hasAgreements && service_terms_url && renewal_terms_url ? (
        <View className="flex-row items-center gap-2">
          <Pressable
            accessibilityLabel={t('cloud.alipay.consent')}
            accessibilityRole="checkbox"
            accessibilityState={{ checked: accepted, disabled: busy }}
            className="min-h-11 items-center justify-center px-1 active:opacity-60"
            disabled={busy}
            hitSlop={6}
            onPress={() => setAcceptedQuote(accepted ? undefined : quote)}
            testID="alipay-checkout-consent"
          >
            <SelectionIndicator control="checkbox" disabled={busy} selected={accepted} />
          </Pressable>
          <Text className="flex-1 text-sm text-foreground">
            <Trans
              components={{
                service: (
                  <Text
                    accessibilityRole="link"
                    className="underline"
                    onPress={() => void openExternalUrl(service_terms_url)}
                  />
                ),
                renewal: (
                  <Text
                    accessibilityRole="link"
                    className="underline"
                    onPress={() => void openExternalUrl(renewal_terms_url)}
                  />
                ),
              }}
              i18nKey="cloud.alipay.consentWithLinks"
              t={t}
            />
          </Text>
        </View>
      ) : (
        <Text accessibilityLiveRegion="polite" className="text-sm text-muted-foreground">
          {t('cloud.alipay.agreementsUnavailable')}
        </Text>
      )}
      <Button
        disabled={!canPay}
        loading={busy}
        onPress={() => {
          if (canPay) onConfirm(accepted);
        }}
        shape="pill"
        size="lg"
        testID="alipay-checkout-confirm"
        variant="default"
      >
        {t('cloud.alipay.confirmAndPay')}
      </Button>
      <Text
        accessibilityRole="link"
        className="self-center text-xs text-muted-foreground underline"
        onPress={() => void openExternalUrl(privacyUrl)}
      >
        {t('cloud.sheet.privacyPolicy')}
      </Text>
    </View>
  );
}

export function AlipayCheckoutPanel({
  view,
  busy,
  canConfirm,
  canContinueOnWeb,
  intervalLabel,
  errorLabel,
  webContinueErrorLabel,
  onPurchaseAction,
  onOpenAccountCenter,
  onContinueOnWeb,
  onRetryQuote,
  onSignIn,
  onDismiss,
}: {
  view: AlipayCheckoutView;
  busy: boolean;
  intervalLabel?: string;
  canConfirm: boolean;
  canContinueOnWeb: boolean;
  errorLabel?: string;
  webContinueErrorLabel?: string;
  onPurchaseAction: (action: 'check' | 'open' | 'refresh' | 'cancel', purchaseId?: string) => void;
  onOpenAccountCenter: () => void;
  onContinueOnWeb: () => void;
  onRetryQuote: () => void;
  onSignIn?: () => void;
  onDismiss: () => void;
}) {
  const { t } = useTranslation();
  if (view.type !== 'outcome') {
    return (
      <>
        <View className="flex-row items-center gap-2">
          <View className="w-11 items-center">
            <Button
              accessibilityLabel={t('common.back')}
              disabled={busy}
              hitSlop={5}
              icon={<ChevronLeftIcon />}
              onPress={onDismiss}
              shape="pill"
              size="sm"
              variant="tonal"
            />
          </View>
          <Text
            accessibilityRole="header"
            className="flex-1 text-center text-base font-semibold text-foreground"
          >
            {t('cloud.billing.channelAlipayApp')}
          </Text>
          <View className="w-11" />
        </View>
        {view.type === 'loading' ? (
          <Text accessibilityLiveRegion="polite" className="p-3 text-center text-muted-foreground">
            {t('cloud.alipay.loadingQuote')}
          </Text>
        ) : (
          <AlipayQuoteForm
            intervalLabel={intervalLabel}
            planTitle={view.selection.planTitle}
            quote={view.quote}
          />
        )}
      </>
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
