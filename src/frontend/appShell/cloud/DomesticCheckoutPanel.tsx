import { Button, Offer, Order, Typography } from '@cherrystudio/ui/components';
import { ContentStack } from '@cherrystudio/ui/layout';
import { type ReactNode, useState } from 'react';
import { Trans, useTranslation } from 'react-i18next';

import { getAppLogo } from '@/frontend/appShell/branding';
import { getLegalLinkUrl } from '@/frontend/utils/legalLinks';
import { openExternalUrl } from '@/frontend/utils/openExternalUrl';

import { formatCnyFen } from './domesticCheckoutController';
import {
  type DomesticCheckoutMethod,
  type DomesticCheckoutPurchase,
  type DomesticCheckoutQuote,
  getDomesticCheckoutDriver,
} from './domesticCheckoutRegistry';
import type { DomesticCheckoutView, DomesticQuoteSelection } from './useDomesticCheckout';

export type DomesticAwaitingReturnView = Readonly<{
  type: 'awaiting_return';
  method: DomesticCheckoutMethod;
  purchase: DomesticCheckoutPurchase;
  selection: DomesticQuoteSelection;
  phase: 'waiting' | 'checking' | 'pending';
}>;

function DomesticOrderForm({
  method,
  firstCycleAmountFen,
  recurringAmountFen,
  planTitle,
  intervalLabel,
}: {
  method: DomesticCheckoutMethod;
  firstCycleAmountFen?: number;
  recurringAmountFen?: number;
  planTitle: string;
  intervalLabel?: string;
}) {
  const { t } = useTranslation();
  const driver = getDomesticCheckoutDriver(method);
  const firstCycle =
    firstCycleAmountFen !== undefined ? formatCnyFen(firstCycleAmountFen) : undefined;
  const renewal = recurringAmountFen !== undefined ? formatCnyFen(recurringAmountFen) : undefined;
  const details = [
    ...(firstCycle ? [{ label: t(driver.i18n.firstCycleLabel), value: firstCycle }] : []),
    ...(renewal ? [{ label: t(driver.i18n.renewalLabel), value: renewal }] : []),
    { label: t(driver.i18n.paymentMethodLabel), value: t(driver.channelLabelKey) },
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

function DomesticFooterActions({
  method,
  busy,
  canPay,
  onConfirm,
  children,
}: {
  method: DomesticCheckoutMethod;
  busy: boolean;
  canPay: boolean;
  onConfirm: () => void;
  children: ReactNode;
}) {
  const { t, i18n } = useTranslation();
  const driver = getDomesticCheckoutDriver(method);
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
        testID={`${driver.testIdPrefix}-confirm`}
        variant="default"
      >
        {t(driver.i18n.confirmAndPay)}
      </Button>

      <Order.PolicyLink onPress={() => void openExternalUrl(privacyUrl)}>
        {t('cloud.sheet.privacyPolicy')}
      </Order.PolicyLink>
    </ContentStack>
  );
}

export function DomesticQuoteFooter({
  method,
  quote,
  busy,
  canConfirm,
  onConfirm,
}: {
  method: DomesticCheckoutMethod;
  quote: DomesticCheckoutQuote;
  busy: boolean;
  canConfirm: boolean;
  onConfirm: (accepted: boolean) => void;
}) {
  const { t, i18n } = useTranslation();
  const driver = getDomesticCheckoutDriver(method);
  const [acceptedQuote, setAcceptedQuote] = useState<DomesticCheckoutQuote>();
  const accepted = acceptedQuote === quote;
  const { serviceTermsUrl, renewalTermsUrl } = driver.getQuoteAgreementLinks(
    quote,
    i18n.resolvedLanguage ?? i18n.language,
  );
  const hasAgreements = driver.hasValidAgreements(quote);
  const canPay = accepted && hasAgreements && canConfirm && !busy;

  return (
    <DomesticFooterActions
      busy={busy}
      canPay={canPay}
      method={method}
      onConfirm={() => onConfirm(accepted)}
    >
      {hasAgreements && serviceTermsUrl && renewalTermsUrl ? (
        <Offer.Consent
          accessibilityLabel={t(driver.i18n.consent)}
          checked={accepted}
          disabled={busy}
          onPress={() => setAcceptedQuote(accepted ? undefined : quote)}
          controlTestID={`${driver.testIdPrefix}-consent`}
        >
          <Trans
            components={{
              service: (
                <Typography.Span
                  accessibilityRole="link"
                  underline
                  onPress={() => void openExternalUrl(serviceTermsUrl)}
                />
              ),
              renewal: (
                <Typography.Span
                  accessibilityRole="link"
                  underline
                  onPress={() => void openExternalUrl(renewalTermsUrl)}
                />
              ),
            }}
            i18nKey={driver.i18n.consentWithLinks}
            t={t}
          />
        </Offer.Consent>
      ) : (
        <Typography.Description accessibilityLiveRegion="polite">
          {t(driver.i18n.agreementsUnavailable)}
        </Typography.Description>
      )}
    </DomesticFooterActions>
  );
}

export function DomesticResumeFooter({
  method,
  busy,
  canConfirm,
  onConfirm,
}: {
  method: DomesticCheckoutMethod;
  busy: boolean;
  canConfirm: boolean;
  onConfirm: () => void;
}) {
  const { t } = useTranslation();
  const driver = getDomesticCheckoutDriver(method);

  return (
    <DomesticFooterActions
      busy={busy}
      canPay={canConfirm && !busy}
      method={method}
      onConfirm={onConfirm}
    >
      <Typography.Description accessibilityLiveRegion="polite">
        {t(driver.i18n.resumeNotice)}
      </Typography.Description>
    </DomesticFooterActions>
  );
}

export function DomesticAwaitingReturnFooter({
  method,
  busy,
  canConfirm,
  onCheckStatus,
  onReopenApp,
}: {
  method: DomesticCheckoutMethod;
  busy: boolean;
  canConfirm: boolean;
  onCheckStatus: () => void;
  onReopenApp?: () => void;
}) {
  const { t } = useTranslation();
  const driver = getDomesticCheckoutDriver(method);
  const actionDisabled = !canConfirm || busy;

  return (
    <ContentStack gap="control">
      <Button
        disabled={actionDisabled}
        loading={busy}
        onPress={onCheckStatus}
        shape="pill"
        size="lg"
        testID={`${driver.testIdPrefix}-check-status`}
        variant="default"
      >
        {t(driver.i18n.checkPaymentNow)}
      </Button>
      {onReopenApp ? (
        <Offer.TextAction
          standalone
          disabled={actionDisabled}
          onPress={onReopenApp}
          controlTestID={`${driver.testIdPrefix}-reopen`}
        >
          {t(driver.i18n.reopenApp)}
        </Offer.TextAction>
      ) : null}
    </ContentStack>
  );
}

export function DomesticCheckoutPanel({
  view,
  intervalLabel,
}: {
  view: DomesticCheckoutView | DomesticAwaitingReturnView;
  intervalLabel?: string;
}) {
  const { t } = useTranslation();
  const driver = getDomesticCheckoutDriver(view.method);
  const awaitingCopy =
    view.type === 'awaiting_return'
      ? view.phase === 'checking'
        ? { title: driver.i18n.checkingPayment, hint: driver.i18n.checkingPaymentHint }
        : view.phase === 'pending'
          ? { title: driver.i18n.paymentNotConfirmed, hint: driver.i18n.paymentNotConfirmedHint }
          : { title: driver.i18n.waitingForPayment, hint: driver.i18n.waitingForPaymentHint }
      : undefined;

  return view.type === 'loading' ? (
    <Order.Loading>{t(driver.i18n.loadingQuote)}</Order.Loading>
  ) : (
    <>
      <DomesticOrderForm
        firstCycleAmountFen={
          view.type === 'quote'
            ? view.quote.first_cycle_amount_fen
            : view.purchase.first_cycle_amount_fen
        }
        intervalLabel={intervalLabel}
        method={view.method}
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
          testID={`${driver.testIdPrefix}-awaiting-status`}
        />
      ) : null}
    </>
  );
}
