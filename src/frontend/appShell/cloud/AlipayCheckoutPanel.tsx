import ChevronLeftIcon from '@cherrystudio/app-icons/icons/chevron-left';
import { Button, Image, SelectionIndicator } from '@cherrystudio/ui/components';
import { type ReactNode, useState } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';

import { getAppLogo } from '@/frontend/appShell/branding';
import { useThemeColor } from '@/frontend/hooks/useThemeColor';
import { getLegalLinkUrl } from '@/frontend/utils/legalLinks';
import { openExternalUrl } from '@/frontend/utils/openExternalUrl';
import type { CloudAlipayPurchase, CloudAlipayQuote } from '@/shared/contracts/cloud';

import { formatCnyFen, hasValidAlipayAgreements } from './alipayCheckoutController';
import type { AlipayCheckoutView, AlipayQuoteSelection } from './useAlipayCheckout';

export type AlipayAwaitingReturnView = Readonly<{
  type: 'awaiting_return';
  purchase: CloudAlipayPurchase;
  selection: AlipayQuoteSelection;
  phase: 'waiting' | 'checking' | 'pending';
}>;

function AlipayOrderForm({
  firstCycleAmountFen,
  recurringAmountFen,
  planTitle,
  intervalLabel,
}: {
  firstCycleAmountFen?: number;
  recurringAmountFen?: number;
  planTitle: string;
  intervalLabel?: string;
}) {
  const { t } = useTranslation();
  const firstCycle =
    firstCycleAmountFen !== undefined ? formatCnyFen(firstCycleAmountFen) : undefined;
  const renewal = recurringAmountFen !== undefined ? formatCnyFen(recurringAmountFen) : undefined;
  const details = [
    ...(firstCycle ? [{ label: t('cloud.alipay.firstCycleLabel'), value: firstCycle }] : []),
    ...(renewal ? [{ label: t('cloud.alipay.renewalLabel'), value: renewal }] : []),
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
        {firstCycle ? (
          <Text className="shrink-0 text-right text-lg font-bold text-foreground tabular-nums">
            {firstCycle}
          </Text>
        ) : null}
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

function AlipayFooterActions({
  busy,
  canPay,
  onConfirm,
  children,
}: {
  busy: boolean;
  canPay: boolean;
  onConfirm: () => void;
  children: ReactNode;
}) {
  const { t, i18n } = useTranslation();
  const privacyUrl = getLegalLinkUrl('privacyPolicy', {
    region: 'cn',
    language: i18n.resolvedLanguage ?? i18n.language,
  });

  return (
    <View className="gap-2.5">
      {children}
      <Button
        disabled={!canPay}
        loading={busy}
        onPress={() => {
          if (canPay) onConfirm();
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
  const { t } = useTranslation();
  const [acceptedQuote, setAcceptedQuote] = useState<CloudAlipayQuote>();
  const accepted = acceptedQuote === quote;
  const { service_terms_url, renewal_terms_url } = quote.agreement_documents ?? {};
  const hasAgreements = hasValidAlipayAgreements(quote);
  const canPay = accepted && hasAgreements && canConfirm && !busy;

  return (
    <AlipayFooterActions busy={busy} canPay={canPay} onConfirm={() => onConfirm(accepted)}>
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
    </AlipayFooterActions>
  );
}

export function AlipayResumeFooter({
  busy,
  canConfirm,
  onConfirm,
}: {
  busy: boolean;
  canConfirm: boolean;
  onConfirm: () => void;
}) {
  const { t } = useTranslation();

  return (
    <AlipayFooterActions busy={busy} canPay={canConfirm && !busy} onConfirm={onConfirm}>
      <Text accessibilityLiveRegion="polite" className="text-sm text-muted-foreground">
        {t('cloud.alipay.resumeNotice')}
      </Text>
    </AlipayFooterActions>
  );
}

export function AlipayAwaitingReturnFooter({
  busy,
  canConfirm,
  onCheckStatus,
  onReopenAlipay,
}: {
  busy: boolean;
  canConfirm: boolean;
  onCheckStatus: () => void;
  onReopenAlipay?: () => void;
}) {
  const { t } = useTranslation();
  const actionDisabled = !canConfirm || busy;

  return (
    <View className="gap-2.5">
      <Button
        disabled={actionDisabled}
        loading={busy}
        onPress={onCheckStatus}
        shape="pill"
        size="lg"
        testID="alipay-checkout-check-status"
        variant="default"
      >
        {t('cloud.alipay.checkPaymentNow')}
      </Button>
      {onReopenAlipay ? (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ disabled: actionDisabled }}
          className="self-center py-1 active:opacity-60"
          disabled={actionDisabled}
          hitSlop={6}
          onPress={onReopenAlipay}
          testID="alipay-checkout-reopen"
        >
          <Text className="text-xs text-muted-foreground">{t('cloud.alipay.reopenAlipay')}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const AWAITING_STATUS_KEYS = {
  checking: {
    hint: 'cloud.alipay.checkingPaymentHint',
    title: 'cloud.alipay.checkingPayment',
  },
  pending: {
    hint: 'cloud.alipay.paymentNotConfirmedHint',
    title: 'cloud.alipay.paymentNotConfirmed',
  },
  waiting: {
    hint: 'cloud.alipay.waitingForPaymentHint',
    title: 'cloud.alipay.waitingForPayment',
  },
} as const;

export function AlipayCheckoutPanel({
  view,
  intervalLabel,
  onDismiss,
}: {
  view: AlipayCheckoutView | AlipayAwaitingReturnView;
  intervalLabel?: string;
  onDismiss: () => void;
}) {
  const { t } = useTranslation();
  const foregroundColor = useThemeColor('foreground');
  const awaitingCopy =
    view.type === 'awaiting_return' ? AWAITING_STATUS_KEYS[view.phase] : undefined;

  return (
    <>
      <View className="flex-row items-center gap-2">
        <View className="w-11 items-center">
          <Button
            accessibilityLabel={t('common.back')}
            hitSlop={5}
            icon={<ChevronLeftIcon />}
            onPress={onDismiss}
            shape="pill"
            size="sm"
            testID="alipay-checkout-back"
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
        <>
          <AlipayOrderForm
            firstCycleAmountFen={
              view.type === 'quote'
                ? view.quote.first_cycle_amount_fen
                : view.purchase.first_cycle_amount_fen
            }
            intervalLabel={intervalLabel}
            planTitle={view.selection.planTitle}
            recurringAmountFen={
              view.type === 'quote'
                ? view.quote.recurring_amount_fen
                : view.purchase.recurring_amount_fen
            }
          />
          {awaitingCopy ? (
            <View
              accessibilityLiveRegion="polite"
              className="items-center gap-1.5 rounded-2xl border border-border bg-secondary px-4 py-3.5"
              testID="alipay-checkout-awaiting-status"
            >
              {view.type === 'awaiting_return' && view.phase === 'checking' ? (
                <ActivityIndicator color={foregroundColor} size="small" />
              ) : null}
              <Text className="text-center text-sm font-medium text-foreground">
                {t(awaitingCopy.title)}
              </Text>
              <Text className="text-center text-xs text-muted-foreground">
                {t(awaitingCopy.hint)}
              </Text>
            </View>
          ) : null}
        </>
      )}
    </>
  );
}
