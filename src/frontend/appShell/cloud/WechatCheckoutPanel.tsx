import { Button, Offer, Order, Typography } from '@cherrystudio/ui/components';
import { ContentStack } from '@cherrystudio/ui/layout';
import { type ReactNode, useState } from 'react';
import { Trans, useTranslation } from 'react-i18next';

import { getAppLogo } from '@/frontend/appShell/branding';
import { getLegalLinkUrl } from '@/frontend/utils/legalLinks';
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
    <Order.Summary
      title={planTitle}
      source={getAppLogo()}
      intervalLabel={intervalLabel}
      amount={firstCycle}
      details={details}
    />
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
        testID="wechat-checkout-confirm"
        variant="default"
      >
        {t('cloud.wechat.confirmAndPay')}
      </Button>

      <Order.PolicyLink onPress={() => void openExternalUrl(privacyUrl)}>
        {t('cloud.sheet.privacyPolicy')}
      </Order.PolicyLink>
    </ContentStack>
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
        <Offer.Consent
          accessibilityLabel={t('cloud.wechat.consent')}
          checked={accepted}
          disabled={busy}
          onPress={() => setAcceptedQuote(accepted ? undefined : quote)}
          controlTestID="wechat-checkout-consent"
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
            i18nKey="cloud.wechat.consentWithLinks"
            t={t}
          />
        </Offer.Consent>
      ) : (
        <Typography.Description accessibilityLiveRegion="polite">
          {t('cloud.wechat.agreementsUnavailable')}
        </Typography.Description>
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
      <Typography.Description accessibilityLiveRegion="polite">
        {t('cloud.wechat.resumeNotice')}
      </Typography.Description>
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
    <ContentStack gap="control">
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
        <Offer.TextAction
          standalone
          disabled={actionDisabled}
          onPress={onReopenWechat}
          controlTestID="wechat-checkout-reopen"
        >
          {t('cloud.wechat.reopenWechat')}
        </Offer.TextAction>
      ) : null}
    </ContentStack>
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
}: {
  view: WechatCheckoutView | WechatAwaitingReturnView;
  intervalLabel?: string;
}) {
  const { t } = useTranslation();
  const awaitingCopy =
    view.type === 'awaiting_return' ? AWAITING_STATUS_KEYS[view.phase] : undefined;

  return view.type === 'loading' ? (
    <Order.Loading>{t('cloud.wechat.loadingQuote')}</Order.Loading>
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
        <Order.Status
          title={t(awaitingCopy.title)}
          hint={t(awaitingCopy.hint)}
          busy={view.type === 'awaiting_return' && view.phase === 'checking'}
          testID="wechat-checkout-awaiting-status"
        />
      ) : null}
    </>
  );
}
