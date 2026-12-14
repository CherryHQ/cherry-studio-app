import { Button, Offer, Order, Typography } from '@cherrystudio/ui/components';
import { ContentStack } from '@cherrystudio/ui/layout';
import { type ReactNode, useState } from 'react';
import { Trans, useTranslation } from 'react-i18next';

import { getAppLogo } from '@/frontend/appShell/branding';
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
    <Order.Summary
      title={planTitle}
      source={getAppLogo()}
      intervalLabel={intervalLabel}
      amount={firstCycle}
      details={details}
    />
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
    <ContentStack gap="control">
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

      <Order.PolicyLink onPress={() => void openExternalUrl(privacyUrl)}>
        {t('cloud.sheet.privacyPolicy')}
      </Order.PolicyLink>
    </ContentStack>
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
        <Offer.Consent
          control="checkbox"
          accessibilityLabel={t('cloud.alipay.consent')}
          checked={accepted}
          disabled={busy}
          onPress={() => setAcceptedQuote(accepted ? undefined : quote)}
          controlTestID="alipay-checkout-consent"
        >
          <Trans
            components={{
              service: (
                <Typography.Span
                  accessibilityRole="link"
                  underline
                  onPress={() => void openExternalUrl(service_terms_url)}
                />
              ),
              renewal: (
                <Typography.Span
                  accessibilityRole="link"
                  underline
                  onPress={() => void openExternalUrl(renewal_terms_url)}
                />
              ),
            }}
            i18nKey="cloud.alipay.consentWithLinks"
            t={t}
          />
        </Offer.Consent>
      ) : (
        <Typography.Description accessibilityLiveRegion="polite">
          {t('cloud.alipay.agreementsUnavailable')}
        </Typography.Description>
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
      <Typography.Description accessibilityLiveRegion="polite">
        {t('cloud.alipay.resumeNotice')}
      </Typography.Description>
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
    <ContentStack gap="control">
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
        <Offer.TextAction
          standalone
          disabled={actionDisabled}
          onPress={onReopenAlipay}
          controlTestID="alipay-checkout-reopen"
        >
          {t('cloud.alipay.reopenAlipay')}
        </Offer.TextAction>
      ) : null}
    </ContentStack>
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
  const awaitingCopy =
    view.type === 'awaiting_return' ? AWAITING_STATUS_KEYS[view.phase] : undefined;

  return (
    <>
      <Order.Header
        title={t('cloud.billing.channelAlipayApp')}
        back={{ label: t('common.back'), onPress: onDismiss, testID: 'alipay-checkout-back' }}
      />
      {view.type === 'loading' ? (
        <Order.Loading>{t('cloud.alipay.loadingQuote')}</Order.Loading>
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
            <Order.Status
              title={t(awaitingCopy.title)}
              hint={t(awaitingCopy.hint)}
              busy={view.type === 'awaiting_return' && view.phase === 'checking'}
              testID="alipay-checkout-awaiting-status"
            />
          ) : null}
        </>
      )}
    </>
  );
}
