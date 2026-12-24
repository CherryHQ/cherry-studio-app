import { Button, Offer, Order, Tabs, Typography, Usage } from '@cherrystudio/ui/components';
import { ContentStack, Inline, avatarMetrics } from '@cherrystudio/ui/layout';
import { type ReactNode, useMemo, useRef, useState } from 'react';
import { Trans, useTranslation } from 'react-i18next';

import { ModelAvatar } from '@/frontend/components/Avatar';
import { getLegalLinkUrl } from '@/frontend/utils/legalLinks';
import { openExternalUrl } from '@/frontend/utils/openExternalUrl';
import { CLOUD_PROVIDER_NAME, type CloudStoreProvider } from '@/shared/contracts/cloud';

import { toCloudModelPreview } from './cloudModelPreview';
import {
  formatCloudNumber,
  formatMediumDate,
  formatPlanModelAllowance,
  formatSubscriptionPrice,
} from './cloudQuotaFormatting';
import {
  type CloudPlanAllowanceGroup,
  type CloudPlanModelAllowanceEntry,
  type CloudPlanSummary,
  type CloudSubscriptionSummary,
  resolveCloudPlanDisplay,
} from './cloudSubscriptionSummary';
import type { DomesticCheckoutMethod } from './domesticCheckoutRegistry';
import type { SubscriptionSheetRequest } from './subscriptionSheetStore';

export type SubscriptionPaymentMethodId = DomesticCheckoutMethod;

export type SubscriptionPaymentMethodOption = Readonly<{
  id: SubscriptionPaymentMethodId;
  label: string;
}>;

export type SubscriptionSheetActionProps = Readonly<{
  primaryCtaLabel?: string;
  offerBadge?: string;
  canResumePendingOrder?: boolean;
  hasSwitchablePendingOrder?: boolean;
  checkoutScopeKey?: string;
  checkoutPanel?: {
    title: string;
    onDismiss: () => void;
    body: ReactNode;
    footer?: ReactNode;
  };
  region?: string;
  storeChannel?: CloudStoreProvider;
  allowPlanPriceFallback?: boolean;
  paymentMethods?: readonly SubscriptionPaymentMethodOption[];
  selectedPaymentMethod?: SubscriptionPaymentMethodId;
  onSelectPaymentMethod?: (method: SubscriptionPaymentMethodId) => void;
  isBillingLoading?: boolean;
  legalFootnote?: string;
  isPrimaryDisabled?: boolean;
  isPrimaryBusy?: boolean;
  isRestoreBusy?: boolean;
  requiresSignIn?: boolean;
  canRetryStoreProducts?: boolean;
  unavailableNotice?: string;
  priceOverrideLabel?: string;
  storeDescription?: string;
  onPrimaryAction?: (selectedPlan: CloudPlanSummary | undefined) => void;
  onRestore?: () => void;
  onWebCheckout?: () => void;
}>;

export type SubscriptionSheetProps = {
  onClose: () => void;
  request: SubscriptionSheetRequest | null;
  summary: CloudSubscriptionSummary;
  selectedPlanId?: string;
  onSelectPlan?: (planId: string) => void;
  actionProps?:
    | SubscriptionSheetActionProps
    | ((plan: CloudPlanSummary | undefined) => SubscriptionSheetActionProps);
};

export function usePresentedCheckout(
  request: SubscriptionSheetRequest | null,
  actionProps?: SubscriptionSheetActionProps,
) {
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
  const dismissedCheckoutRef = useRef<NonNullable<
    SubscriptionSheetActionProps['checkoutPanel']
  > | null>(null);
  const dismiss = () => {
    if (!presentedCheckout || dismissedCheckoutRef.current === presentedCheckout) return;
    dismissedCheckoutRef.current = presentedCheckout;
    presentedCheckout.onDismiss();
  };
  const onClosed = () => {
    if (dismissedCheckoutRef.current === presentedCheckout) {
      dismissedCheckoutRef.current = null;
    }
    setCheckoutExit((current) =>
      current && current.panel === presentedCheckout ? { ...current, settled: true } : current,
    );
  };
  return {
    isCheckoutPresented: Boolean(presentedCheckout),
    presentedCheckout,
    open: Boolean(checkout),
    dismiss,
    onClosed,
  };
}

export function SubscriptionCheckoutSheet({
  checkout,
}: {
  checkout: ReturnType<typeof usePresentedCheckout>;
}) {
  const { t } = useTranslation();
  const { presentedCheckout, open, dismiss, onClosed } = checkout;
  if (!presentedCheckout) return null;
  return (
    <Order.Sheet
      closeLabel={t('common.close')}
      footer={presentedCheckout.footer}
      onClose={dismiss}
      onClosed={onClosed}
      onDismissStart={dismiss}
      open={open}
      testID="alipay-checkout-sheet"
      title={presentedCheckout.title}
    >
      {presentedCheckout.body}
    </Order.Sheet>
  );
}

export function SubscriptionSheet({
  onClose,
  request,
  summary,
  selectedPlanId: controlledPlanId,
  onSelectPlan,
  actionProps: providedActions,
}: SubscriptionSheetProps) {
  const { t, i18n } = useTranslation();
  const [entry, setEntry] = useState({
    request,
    planId: request?.planId,
    agreed: false,
  });
  if (entry.request !== request) {
    setEntry({ request, planId: request?.planId, agreed: false });
  }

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
  const planTitle = actionPlan?.display_name ?? CLOUD_PROVIDER_NAME;
  const language = i18n.resolvedLanguage ?? i18n.language;
  const expiryTime = summary.activeExpiresAt ? Date.parse(summary.activeExpiresAt) : NaN;
  const expiryDate = Number.isFinite(expiryTime)
    ? formatMediumDate(expiryTime, language)
    : undefined;
  const display = resolveCloudPlanDisplay(actionPlan?.display, language);
  const contextualSubtitle =
    !isSubscribed &&
    request?.modelName &&
    (!request.modelId || selectedPlan?.models?.some((model) => model.id === request.modelId))
      ? t('cloud.sheet.unlockModelSubtitle', { model: request.modelName })
      : undefined;
  const badge = (!isSubscribed ? actionProps?.offerBadge : undefined) ?? display?.badge;
  const highlights = display?.highlights ?? [];
  const price =
    (!actionProps?.storeChannel || actionProps?.allowPlanPriceFallback) &&
    actionPlan?.subscription_price
      ? formatSubscriptionPrice(actionPlan.subscription_price, language, t)
      : undefined;
  const isLoading = actionProps?.isBillingLoading;
  const resolvedPriceLabel = isLoading
    ? undefined
    : (actionProps?.priceOverrideLabel ?? price?.combinedLabel);
  const storeDescription =
    !isSubscribed && !contextualSubtitle ? actionProps?.storeDescription : undefined;
  const hasAllowance = summary.planAllowanceGroups.length > 0;
  const checkoutSheet = usePresentedCheckout(request, actionProps);
  const { isCheckoutPresented } = checkoutSheet;
  const hasModelAllowance = summary.planAllowanceGroups.some((group) =>
    group.models.some((model) => model.allowance !== undefined),
  );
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
  const subscriptionTermsUrl = getLegalLinkUrl('subscriptionTerms', legalContext);
  const quotaDetailsUrl = hasModelAllowance
    ? getLegalLinkUrl('subscriptionQuotaDetails', legalContext)
    : undefined;

  return (
    <>
      <Offer
        inert={isCheckoutPresented}
        title={t('cloud.subscription')}
        close={{ label: t('common.close'), onPress: onClose, testID: 'subscription-page-close' }}
        footer={
          <SubscriptionSheetFooter
            actionProps={actionProps}
            agreed={entry.agreed}
            inert={isCheckoutPresented}
            isSubscribed={isSubscribed}
            onToggleAgreement={() =>
              setEntry((current) => ({ ...current, agreed: !current.agreed }))
            }
            plan={actionPlan}
            planTitle={planTitle}
            priceLabel={resolvedPriceLabel}
            subscriptionTermsUrl={subscriptionTermsUrl}
          />
        }
      >
        {!isSubscribed && availablePaidPlans.length > 1 ? (
          <Tabs
            variant="segmented"
            items={availablePaidPlans.map((plan) => ({
              value: plan.id,
              label: plan.display_name,
              disabled: isCheckoutPresented,
            }))}
            value={selectedPlan?.id ?? availablePaidPlans[0].id}
            onValueChange={(planId) => {
              if (isCheckoutPresented) return;
              if (controlledPlanId === undefined) setEntry({ ...entry, planId });
              onSelectPlan?.(planId);
            }}
          />
        ) : null}

        <Offer.Title
          title={planTitle}
          badge={badge}
          price={resolvedPriceLabel}
          activeLabel={
            isSubscribed
              ? expiryDate
                ? t('cloud.sheet.activeUntil', { date: expiryDate })
                : t('cloud.sheet.activeStatus')
              : undefined
          }
          subtitle={contextualSubtitle}
          description={storeDescription}
        />
        {highlights.length > 0 || hasAllowance ? (
          <ContentStack gap="page">
            {highlights.length > 0 ? <Offer.Highlights items={highlights} /> : null}
            {hasAllowance ? (
              <ContentStack gap="panel">
                <PlanAllowanceList groups={summary.planAllowanceGroups} />
                <PlanAllowanceNotes
                  groups={summary.planAllowanceGroups}
                  inert={isCheckoutPresented}
                  quotaDetailsUrl={quotaDetailsUrl}
                />
              </ContentStack>
            ) : null}
          </ContentStack>
        ) : null}
        {!isSubscribed && actionProps?.paymentMethods && actionProps.paymentMethods.length > 1 ? (
          <ContentStack gap="snug">
            <Typography.Caption>{t('cloud.billing.paymentMethodLabel')}</Typography.Caption>
            <Tabs
              accessibilityLabel={t('cloud.billing.paymentMethodLabel')}
              variant="segmented"
              testID="subscription-payment-method-selector"
              items={actionProps.paymentMethods.map((method) => ({
                value: method.id,
                label: method.label,
                disabled: isCheckoutPresented,
                testID: `subscription-payment-method-${method.id}`,
              }))}
              value={actionProps.selectedPaymentMethod ?? actionProps.paymentMethods[0].id}
              onValueChange={(method) => {
                if (isCheckoutPresented) return;
                actionProps.onSelectPaymentMethod?.(method);
              }}
            />
          </ContentStack>
        ) : null}
      </Offer>
      <SubscriptionCheckoutSheet checkout={checkoutSheet} />
    </>
  );
}

function summarizeAllowanceFlags(groups: readonly CloudPlanAllowanceGroup[]) {
  const hasRollingWindow = groups.some((group) => group.hasRollingWindow);
  let hasNonRollingAllowance = false;
  let hasDailyWindow = false;
  for (const group of groups) {
    for (const model of group.models) {
      const windowType = model.allowance?.window_type;
      if (windowType === 'rolling') continue;
      if (windowType === 'calendar_day') hasDailyWindow = true;
      if (model.allowance !== undefined) hasNonRollingAllowance = true;
    }
  }
  return { hasRollingWindow, hasNonRollingAllowance, hasDailyWindow };
}

function PlanAllowanceList({ groups }: { groups: readonly CloudPlanAllowanceGroup[] }) {
  const { t, i18n } = useTranslation();
  const language = i18n.resolvedLanguage ?? i18n.language;
  const { hasRollingWindow, hasDailyWindow } = summarizeAllowanceFlags(groups);
  const columns = new Map<string, CloudPlanModelAllowanceEntry[]>();

  for (const group of groups) {
    for (const model of group.models) {
      const { allowance } = model;
      let label: string;
      if (allowance?.window_type === 'rolling' && allowance.duration_seconds !== undefined) {
        label = t('cloud.sheet.rollingAllowanceColumn', {
          days: formatCloudNumber(allowance.duration_seconds / 86_400, language, {
            maximumFractionDigits: 6,
          }),
        });
      } else if (allowance?.window_type === 'calendar_day') {
        label = t('cloud.calendarDay');
      } else {
        label =
          group.kind === 'requests'
            ? t('cloud.sheet.monthlyRequestsColumn')
            : t('cloud.sheet.monthlyUsageColumn');
      }
      const models = columns.get(label);
      if (models) models.push(model);
      else columns.set(label, [model]);
    }
  }

  const showWindowHeading = columns.size > 1 || hasRollingWindow || hasDailyWindow;

  return (
    <ContentStack gap="group">
      <Inline gap="compact" justify="between">
        <Typography.Body accessibilityRole="header" emphasis="strong">
          {t('cloud.sheet.modelColumn')}
        </Typography.Body>
        <Typography.Body accessibilityRole="header" align="right" emphasis="strong" fit="shrink">
          {hasRollingWindow || hasDailyWindow
            ? t('cloud.sheet.singleModelUsageLimits')
            : t('cloud.sheet.monthlyUsageLimits')}
        </Typography.Body>
      </Inline>

      <ContentStack gap="group">
        {Array.from(columns, ([label, models]) => {
          const hasLowerAllowance = models.some(
            (entry) => entry.ratio !== undefined && entry.ratio < 1,
          );
          return (
            <ContentStack gap="panel" key={label}>
              {showWindowHeading ? <Usage.WindowTitle>{label}</Usage.WindowTitle> : null}
              {models.map(({ id, catalogModel, displayName, allowance, ratio }) => {
                const amount = allowance && formatPlanModelAllowance(allowance, language, t);
                const isTopAllowance = amount !== undefined && ratio === 1 && hasLowerAllowance;
                return (
                  <Usage.Comparison
                    key={id}
                    title={displayName}
                    leading={
                      catalogModel ? (
                        <ModelAvatar
                          model={toCloudModelPreview(catalogModel)}
                          size={avatarMetrics.offer}
                        />
                      ) : undefined
                    }
                    emphasized={isTopAllowance}
                    value={
                      amount === undefined
                        ? t('cloud.usage.sharedQuota')
                        : allowance?.measurement_kind === 'requests'
                          ? amount
                          : t('cloud.sheet.usageMaximum', { amount })
                    }
                    percent={
                      amount !== undefined && ratio !== undefined
                        ? Math.round(ratio * 100)
                        : undefined
                    }
                  />
                );
              })}
            </ContentStack>
          );
        })}
      </ContentStack>
    </ContentStack>
  );
}

function PlanAllowanceNotes({
  groups,
  inert = false,
  quotaDetailsUrl,
}: {
  groups: readonly CloudPlanAllowanceGroup[];
  inert?: boolean;
  quotaDetailsUrl?: string;
}) {
  const { t } = useTranslation();
  const { hasRollingWindow, hasNonRollingAllowance } = summarizeAllowanceFlags(groups);
  if (!hasNonRollingAllowance && !hasRollingWindow) return null;

  const renderDetailsLink = (withTestId: boolean) => (
    <Typography.Span
      accessibilityRole="link"
      tone="default"
      underline
      onPress={() => {
        if (!inert && quotaDetailsUrl) void openExternalUrl(quotaDetailsUrl);
      }}
      testID={withTestId ? 'subscription-quota-details-link' : undefined}
    />
  );

  return (
    <ContentStack gap="snug">
      {hasNonRollingAllowance ? (
        <Offer.Note>
          <Trans
            components={{ details: renderDetailsLink(true) }}
            i18nKey="cloud.sheet.monthlyAllowanceNote"
            t={t}
          />
        </Offer.Note>
      ) : null}
      {hasRollingWindow ? (
        <Offer.Note>
          <Trans
            components={{ details: renderDetailsLink(!hasNonRollingAllowance) }}
            i18nKey="cloud.sheet.rollingAllowanceNote"
            t={t}
          />
        </Offer.Note>
      ) : null}
    </ContentStack>
  );
}

function SubscriptionSheetFooter({
  actionProps,
  agreed,
  inert = false,
  isSubscribed,
  onToggleAgreement,
  planTitle,
  plan,
  priceLabel,
  subscriptionTermsUrl,
}: {
  actionProps?: SubscriptionSheetActionProps;
  agreed: boolean;
  inert?: boolean;
  isSubscribed: boolean;
  onToggleAgreement: () => void;
  planTitle: string;
  plan?: CloudPlanSummary;
  priceLabel?: string;
  subscriptionTermsUrl: string;
}) {
  const { t } = useTranslation();
  const showPrimary = !isSubscribed || Boolean(actionProps?.onPrimaryAction);
  const actionsBusy = Boolean(actionProps?.isPrimaryBusy || actionProps?.isRestoreBusy);
  const showAgreement =
    !isSubscribed && !actionProps?.requiresSignIn && !actionProps?.canResumePendingOrder;
  const requiresAgreement = showAgreement && !actionProps?.canRetryStoreProducts;
  const isPrimaryDisabled = Boolean(
    inert ||
    actionProps?.isPrimaryDisabled ||
    actionProps?.isBillingLoading ||
    actionsBusy ||
    !actionProps?.onPrimaryAction ||
    (requiresAgreement && !agreed),
  );
  const primaryLabel =
    actionProps?.primaryCtaLabel ??
    (isSubscribed
      ? t('cloud.sheet.manageSubscription')
      : priceLabel
        ? t('cloud.sheet.subscribeWithPrice', { price: priceLabel })
        : t('cloud.sheet.subscribeToPlan', { plan: planTitle }));
  const footnote =
    actionProps?.legalFootnote ?? (isSubscribed ? t('cloud.sheet.manageFootnote') : undefined);
  const onRestore = !isSubscribed ? actionProps?.onRestore : undefined;
  const onWebCheckout = !isSubscribed ? actionProps?.onWebCheckout : undefined;
  const agreementLink = (
    <Typography.Span
      accessibilityRole="link"
      tone="link"
      underline
      onPress={() => {
        if (!inert) void openExternalUrl(subscriptionTermsUrl);
      }}
    />
  );

  return (
    <ContentStack gap="compact">
      {showPrimary ? (
        <Button
          disabled={isPrimaryDisabled}
          focusable={!inert}
          loading={actionProps?.isBillingLoading || actionProps?.isPrimaryBusy}
          onPress={() => {
            if (!isPrimaryDisabled) actionProps?.onPrimaryAction?.(plan);
          }}
          shape="pill"
          size="lg"
          tabIndex={inert ? -1 : undefined}
          testID="subscription-sheet-primary-cta"
          variant="default"
        >
          {primaryLabel}
        </Button>
      ) : null}
      {actionProps?.unavailableNotice ? (
        <Typography.Caption accessibilityLiveRegion="polite" align="center">
          {actionProps.unavailableNotice}
        </Typography.Caption>
      ) : null}
      {footnote ? (
        <Typography.Caption align="center">
          {footnote}
          {isSubscribed ? (
            <>
              {' · '}
              <Typography.Span
                accessibilityRole="link"
                tone="link"
                underline
                onPress={() => {
                  if (!inert) void openExternalUrl(subscriptionTermsUrl);
                }}
              >
                {t('cloud.sheet.subscriptionServiceAgreement')}
              </Typography.Span>
            </>
          ) : null}
        </Typography.Caption>
      ) : null}
      {showAgreement ? (
        <Offer.Consent
          accessibilityLabel={t('cloud.sheet.consentWithServiceAgreement').replace(
            /<\/?agreement>/g,
            '',
          )}
          checked={agreed}
          disabled={actionsBusy || inert}
          onPress={onToggleAgreement}
          controlTestID="subscription-agreement-toggle"
        >
          <Trans
            components={{ agreement: agreementLink }}
            i18nKey="cloud.sheet.consentWithServiceAgreement"
            t={t}
          />
        </Offer.Consent>
      ) : null}
      {onRestore || onWebCheckout ? (
        <Offer.Actions>
          {onRestore ? (
            <Offer.TextAction
              busy={actionProps?.isRestoreBusy}
              disabled={actionsBusy || inert}
              onPress={onRestore}
              controlTestID="subscription-sheet-restore"
            >
              {t('cloud.sheet.restorePurchases')}
            </Offer.TextAction>
          ) : null}
          {onRestore && onWebCheckout ? <Typography.Caption>·</Typography.Caption> : null}
          {onWebCheckout ? (
            <Offer.TextAction
              role="link"
              disabled={actionsBusy || inert}
              onPress={onWebCheckout}
              controlTestID="subscription-sheet-secondary-cta"
            >
              {t('cloud.billing.subscribeWeb')}
            </Offer.TextAction>
          ) : null}
        </Offer.Actions>
      ) : null}
    </ContentStack>
  );
}
