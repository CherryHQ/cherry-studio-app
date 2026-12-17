import { Button, Offer, Tabs, Typography, Usage } from '@cherrystudio/ui/components';
import { ContentStack, Inline, avatarMetrics } from '@cherrystudio/ui/layout';
import { type ReactNode, useState } from 'react';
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
import {
  type ResolvedSubscriptionPageCta,
  interpolateSubscriptionCta,
  resolveSubscriptionPageView,
} from './subscriptionPageConfig';
import type { SubscriptionSheetRequest } from './subscriptionSheetStore';

export type SubscriptionSheetActionProps = Readonly<{
  primaryCtaLabel?: string;
  checkoutPanel?: { body: ReactNode; footer?: ReactNode };
  region?: string;
  storeChannel?: CloudStoreProvider;
  allowPlanPriceFallback?: boolean;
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

type SubscriptionSheetProps = {
  onClose: () => void;
  request: SubscriptionSheetRequest | null;
  summary: CloudSubscriptionSummary;
  selectedPlanId?: string;
  onSelectPlan?: (planId: string) => void;
  actionProps?:
    | SubscriptionSheetActionProps
    | ((plan: CloudPlanSummary | undefined) => SubscriptionSheetActionProps);
};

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
    agreed: Boolean(request?.agreed),
  });
  if (entry.request !== request) {
    setEntry({ request, planId: request?.planId, agreed: Boolean(request?.agreed) });
  }

  const { activePlan, availablePaidPlans, featuredAvailablePlan, isSubscribed } = summary;
  const selectedPlan =
    availablePaidPlans.find((plan) => plan.id === (controlledPlanId ?? entry.planId)) ??
    featuredAvailablePlan ??
    availablePaidPlans[0];
  const actionPlan = isSubscribed ? activePlan : selectedPlan;
  const actionProps =
    typeof providedActions === 'function' ? providedActions(actionPlan) : providedActions;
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
  const badge = display?.badge;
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
  const checkout = actionProps?.checkoutPanel;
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
  const pageView =
    !checkout && summary.pageConfig
      ? resolveSubscriptionPageView({
          config: summary.pageConfig,
          planId: actionPlan?.id,
          language,
        })
      : undefined;

  return (
    <Offer
      background={pageView?.background}
      title={pageView?.headerTitle ?? t('cloud.subscription')}
      close={{ label: t('common.close'), onPress: onClose, testID: 'subscription-page-close' }}
      footer={
        checkout ? (
          checkout.footer
        ) : (
          <SubscriptionSheetFooter
            actionProps={actionProps}
            agreed={entry.agreed}
            isSubscribed={isSubscribed}
            onToggleAgreement={() =>
              setEntry((current) => ({ ...current, agreed: !current.agreed }))
            }
            pageCta={pageView?.cta}
            plan={actionPlan}
            planTitle={planTitle}
            priceLabel={resolvedPriceLabel}
            subscriptionTermsUrl={subscriptionTermsUrl}
          />
        )
      }
    >
      {checkout ? (
        checkout.body
      ) : (
        <>
          {!isSubscribed && availablePaidPlans.length > 1 ? (
            <Tabs
              variant="segmented"
              items={availablePaidPlans.map((plan) => ({
                value: plan.id,
                label: plan.display_name,
              }))}
              value={selectedPlan?.id ?? availablePaidPlans[0].id}
              onValueChange={(planId) => {
                if (controlledPlanId === undefined) setEntry({ ...entry, planId });
                onSelectPlan?.(planId);
              }}
            />
          ) : null}

          {pageView?.hero?.imageUrl ? (
            <Offer.Media
              aspectRatio={pageView.hero.imageAspectRatio}
              imageUrl={pageView.hero.imageUrl}
            />
          ) : null}

          <Offer.Title
            title={pageView?.hero?.title ?? planTitle}
            badge={pageView?.hero?.badge ?? badge}
            price={resolvedPriceLabel}
            activeLabel={
              isSubscribed
                ? expiryDate
                  ? t('cloud.sheet.activeUntil', { date: expiryDate })
                  : t('cloud.sheet.activeStatus')
                : undefined
            }
            subtitle={contextualSubtitle ?? pageView?.hero?.subtitle}
            description={storeDescription}
          />
          {pageView ? (
            pageView.sections.length > 0 ? (
              <ContentStack gap="page">
                {pageView.sections.map((section) => {
                  switch (section.type) {
                    case 'media':
                      return (
                        <Offer.Media
                          aspectRatio={section.aspectRatio}
                          caption={section.caption}
                          imageUrl={section.imageUrl}
                          key={section.id}
                        />
                      );
                    case 'highlights':
                      return <Offer.Highlights items={section.items} key={section.id} />;
                    case 'allowances':
                      return section.visible && hasAllowance ? (
                        <ContentStack gap="panel" key={section.id}>
                          <PlanAllowanceList groups={summary.planAllowanceGroups} />
                          <PlanAllowanceNotes
                            groups={summary.planAllowanceGroups}
                            quotaDetailsUrl={quotaDetailsUrl}
                          />
                        </ContentStack>
                      ) : null;
                    case 'note':
                      return <Offer.Note key={section.id}>{section.text}</Offer.Note>;
                  }
                })}
              </ContentStack>
            ) : null
          ) : highlights.length > 0 || hasAllowance ? (
            <ContentStack gap="page">
              {highlights.length > 0 ? <Offer.Highlights items={highlights} /> : null}
              {hasAllowance ? (
                <ContentStack gap="panel">
                  <PlanAllowanceList groups={summary.planAllowanceGroups} />
                  <PlanAllowanceNotes
                    groups={summary.planAllowanceGroups}
                    quotaDetailsUrl={quotaDetailsUrl}
                  />
                </ContentStack>
              ) : null}
            </ContentStack>
          ) : null}
        </>
      )}
    </Offer>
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
  quotaDetailsUrl,
}: {
  groups: readonly CloudPlanAllowanceGroup[];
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
        if (quotaDetailsUrl) void openExternalUrl(quotaDetailsUrl);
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
  isSubscribed,
  onToggleAgreement,
  pageCta,
  planTitle,
  plan,
  priceLabel,
  subscriptionTermsUrl,
}: {
  actionProps?: SubscriptionSheetActionProps;
  agreed: boolean;
  isSubscribed: boolean;
  onToggleAgreement: () => void;
  pageCta?: ResolvedSubscriptionPageCta;
  planTitle: string;
  plan?: CloudPlanSummary;
  priceLabel?: string;
  subscriptionTermsUrl: string;
}) {
  const { t } = useTranslation();
  const showPrimary = !isSubscribed || Boolean(actionProps?.onPrimaryAction);
  const actionsBusy = Boolean(actionProps?.isPrimaryBusy || actionProps?.isRestoreBusy);
  const showAgreement = !isSubscribed && !actionProps?.requiresSignIn;
  const requiresAgreement = showAgreement && !actionProps?.canRetryStoreProducts;
  const isPrimaryDisabled = Boolean(
    actionProps?.isPrimaryDisabled ||
    actionProps?.isBillingLoading ||
    actionsBusy ||
    !actionProps?.onPrimaryAction ||
    (requiresAgreement && !agreed),
  );
  const configuredLabel =
    !isSubscribed && pageCta?.labelTemplate
      ? interpolateSubscriptionCta(pageCta.labelTemplate, {
          price: priceLabel,
          plan: planTitle,
        })
      : undefined;
  const primaryLabel =
    actionProps?.primaryCtaLabel ??
    (isSubscribed
      ? t('cloud.sheet.manageSubscription')
      : (configuredLabel ??
        (priceLabel
          ? t('cloud.sheet.subscribeWithPrice', { price: priceLabel })
          : t('cloud.sheet.subscribeToPlan', { plan: planTitle }))));
  const useCustomOfferCta = Boolean(
    !isSubscribed &&
    !actionProps?.primaryCtaLabel &&
    pageCta &&
    (pageCta.backgroundColor || pageCta.textColor),
  );
  const ctaShape = !isSubscribed && pageCta ? pageCta.shape : 'pill';
  const ctaVariant = !isSubscribed && pageCta ? pageCta.variant : 'default';
  const ctaHint = !isSubscribed ? pageCta?.hint : undefined;
  const footnote =
    actionProps?.legalFootnote ?? (isSubscribed ? t('cloud.sheet.manageFootnote') : undefined);
  const onRestore = !isSubscribed ? actionProps?.onRestore : undefined;
  const onWebCheckout = !isSubscribed ? actionProps?.onWebCheckout : undefined;
  const agreementLink = (
    <Typography.Span
      accessibilityRole="link"
      tone="link"
      underline
      onPress={() => void openExternalUrl(subscriptionTermsUrl)}
    />
  );

  return (
    <ContentStack gap="compact">
      {showPrimary ? (
        useCustomOfferCta ? (
          <Offer.Cta
            backgroundColor={pageCta?.backgroundColor}
            disabled={isPrimaryDisabled}
            loading={actionProps?.isBillingLoading || actionProps?.isPrimaryBusy}
            onPress={() => {
              if (!isPrimaryDisabled) actionProps?.onPrimaryAction?.(plan);
            }}
            shape={ctaShape}
            testID="subscription-sheet-primary-cta"
            textColor={pageCta?.textColor}
            variant={ctaVariant}
          >
            {primaryLabel}
          </Offer.Cta>
        ) : (
          <Button
            disabled={isPrimaryDisabled}
            loading={actionProps?.isBillingLoading || actionProps?.isPrimaryBusy}
            onPress={() => {
              if (!isPrimaryDisabled) actionProps?.onPrimaryAction?.(plan);
            }}
            shape={ctaShape}
            size="lg"
            testID="subscription-sheet-primary-cta"
            variant={ctaVariant}
          >
            {primaryLabel}
          </Button>
        )
      ) : null}
      {ctaHint ? <Typography.Caption align="center">{ctaHint}</Typography.Caption> : null}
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
                onPress={() => void openExternalUrl(subscriptionTermsUrl)}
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
          disabled={actionsBusy}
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
              disabled={actionsBusy}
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
              disabled={actionsBusy}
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
