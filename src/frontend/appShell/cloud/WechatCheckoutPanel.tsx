import ChevronLeftIcon from '@cherrystudio/app-icons/icons/chevron-left';
import { Button, Image, SelectionIndicator } from '@cherrystudio/ui/components';
import { type ReactNode, useState } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';

import { getAppLogo } from '@/frontend/appShell/branding';
import { getPrivacyPolicyUrl } from '@/frontend/appShell/privacy';
import { useThemeColor } from '@/frontend/hooks/useThemeColor';
import { openExternalUrl } from '@/frontend/utils/openExternalUrl';
import type { CloudWechatPurchase, CloudWechatQuote } from '@/shared/contracts/cloud';

import { formatCnyFen } from './alipayCheckoutController';
import type { WechatCheckoutView, WechatQuoteSelection } from './useWechatCheckout';
import { hasValidWechatAgreements } from './wechatCheckoutController';

export type WechatAwaitingReturnView = Readonly<{
  type: 'awaiting_return';
  purchase: CloudWechatPurchase;
  selection: WechatQuoteSelection;
  phase: 'waiting' | 'checking' | 'pending';
}>;

function WechatOrderForm({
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
    ...(firstCycle ? [{ label: t('cloud.wechat.firstCycleLabel'), value: firstCycle }] : []),
    ...(renewal ? [{ label: t('cloud.wechat.renewalLabel'), value: renewal }] : []),
    { label: t('cloud.wechat.paymentMethodLabel'), value: t('cloud.billing.channelWechatApp') },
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

function WechatFooterActions({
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
  const privacyUrl = getPrivacyPolicyUrl(i18n.resolvedLanguage ?? i18n.language);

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
        testID="wechat-checkout-confirm"
        variant="default"
      >
        {t('cloud.wechat.confirmAndPay')}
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

export function WechatQuoteFooter({
  quote,
  busy,
  canConfirm,
  onConfirm,
}: {
  quote: CloudWechatQuote;
  busy: boolean;
  canConfirm: boolean;
  onConfirm: (accepted: boolean) => void;
}) {
  const { t } = useTranslation();
  const [acceptedQuote, setAcceptedQuote] = useState<CloudWechatQuote>();
  const accepted = acceptedQuote === quote;
  const { service_terms_url, renewal_terms_url } = quote.agreement_documents ?? {};
  const hasAgreements = hasValidWechatAgreements(quote);
  const canPay = accepted && hasAgreements && canConfirm && !busy;

  return (
    <WechatFooterActions busy={busy} canPay={canPay} onConfirm={() => onConfirm(accepted)}>
      {hasAgreements && service_terms_url && renewal_terms_url ? (
        <View className="flex-row items-center gap-2">
          <Pressable
            accessibilityLabel={t('cloud.wechat.consent')}
            accessibilityRole="checkbox"
            accessibilityState={{ checked: accepted, disabled: busy }}
            className="min-h-11 items-center justify-center px-1 active:opacity-60"
            disabled={busy}
            hitSlop={6}
            onPress={() => setAcceptedQuote(accepted ? undefined : quote)}
            testID="wechat-checkout-consent"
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
              i18nKey="cloud.wechat.consentWithLinks"
              t={t}
            />
          </Text>
        </View>
      ) : (
        <Text accessibilityLiveRegion="polite" className="text-sm text-muted-foreground">
          {t('cloud.wechat.agreementsUnavailable')}
        </Text>
      )}
    </WechatFooterActions>
  );
}

export function WechatResumeFooter({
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
    <WechatFooterActions busy={busy} canPay={canConfirm && !busy} onConfirm={onConfirm}>
      <Text accessibilityLiveRegion="polite" className="text-sm text-muted-foreground">
        {t('cloud.wechat.resumeNotice')}
      </Text>
    </WechatFooterActions>
  );
}

export function WechatAwaitingReturnFooter({
  busy,
  canConfirm,
  onCheckStatus,
  onReopenWechat,
}: {
  busy: boolean;
  canConfirm: boolean;
  onCheckStatus: () => void;
  onReopenWechat?: () => void;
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
        testID="wechat-checkout-check-status"
        variant="default"
      >
        {t('cloud.wechat.checkPaymentNow')}
      </Button>
      {onReopenWechat ? (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ disabled: actionDisabled }}
          className="self-center py-1 active:opacity-60"
          disabled={actionDisabled}
          hitSlop={6}
          onPress={onReopenWechat}
          testID="wechat-checkout-reopen"
        >
          <Text className="text-xs text-muted-foreground">{t('cloud.wechat.reopenWechat')}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const AWAITING_STATUS_KEYS = {
  checking: {
    hint: 'cloud.wechat.checkingPaymentHint',
    title: 'cloud.wechat.checkingPayment',
  },
  pending: {
    hint: 'cloud.wechat.paymentNotConfirmedHint',
    title: 'cloud.wechat.paymentNotConfirmed',
  },
  waiting: {
    hint: 'cloud.wechat.waitingForPaymentHint',
    title: 'cloud.wechat.waitingForPayment',
  },
} as const;

export function WechatCheckoutPanel({
  view,
  intervalLabel,
  onDismiss,
}: {
  view: WechatCheckoutView | WechatAwaitingReturnView;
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
            testID="wechat-checkout-back"
            variant="tonal"
          />
        </View>
        <Text
          accessibilityRole="header"
          className="flex-1 text-center text-base font-semibold text-foreground"
        >
          {t('cloud.billing.channelWechatApp')}
        </Text>
        <View className="w-11" />
      </View>
      {view.type === 'loading' ? (
        <Text accessibilityLiveRegion="polite" className="p-3 text-center text-muted-foreground">
          {t('cloud.wechat.loadingQuote')}
        </Text>
      ) : (
        <>
          <WechatOrderForm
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
              testID="wechat-checkout-awaiting-status"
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
