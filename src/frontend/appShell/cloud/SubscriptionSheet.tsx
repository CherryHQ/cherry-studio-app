import CheckIcon from '@cherrystudio/app-icons/icons/check';
import XIcon from '@cherrystudio/app-icons/icons/x';
import { Button, SelectionIndicator } from '@cherrystudio/ui/components';
import { type ReactNode, useState } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { getPrivacyPolicyUrl } from '@/frontend/appShell/privacy';
import { ModelAvatar } from '@/frontend/components/Avatar';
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
import type { SubscriptionSheetRequest } from './subscriptionSheetStore';

export type SubscriptionSheetActionProps = Readonly<{
  primaryCtaLabel?: string;
  checkoutPanel?: { body: ReactNode; footer?: ReactNode };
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
  open: boolean;
  onClose: () => void;
  request: SubscriptionSheetRequest | null;
  summary: CloudSubscriptionSummary;
  selectedPlanId?: string;
  onSelectPlan?: (planId: string) => void;
  actionProps?:
    | SubscriptionSheetActionProps
    | ((plan: CloudPlanSummary | undefined) => SubscriptionSheetActionProps);
};

const APPLE_TERMS_URL = 'https://www.apple.com/legal/internet-services/itunes/dev/stdeula/';
const CN_QUOTA_DETAILS_URL = 'https://cherryai.com.cn/subscription#plus-rates-title';
const GLOBAL_QUOTA_DETAILS_URL = 'https://cherryai.com/subscription/usage';

function getQuotaDetailsUrl(groups: readonly CloudPlanAllowanceGroup[], language: string): string {
  if (groups.some((group) => group.kind === 'CNY')) return CN_QUOTA_DETAILS_URL;
  if (groups.some((group) => group.kind === 'USD')) return GLOBAL_QUOTA_DETAILS_URL;
  const tag = language.toLowerCase();
  return tag === 'zh-cn' || /^zh-hans(?:-|$)/.test(tag)
    ? CN_QUOTA_DETAILS_URL
    : GLOBAL_QUOTA_DETAILS_URL;
}

export function SubscriptionSheet({ open, ...props }: SubscriptionSheetProps) {
  return open ? <SubscriptionPageContent {...props} /> : null;
}

function SubscriptionPageContent({
  onClose,
  request,
  summary,
  selectedPlanId: controlledPlanId,
  onSelectPlan,
  actionProps: providedActions,
}: Omit<SubscriptionSheetProps, 'open'>) {
  const { t, i18n } = useTranslation();
  const insets = useSafeAreaInsets();
  const [entry, setEntry] = useState({ request, planId: request?.planId, agreed: false });
  if (entry.request !== request) setEntry({ request, planId: request?.planId, agreed: false });

  const { activePlan, availablePaidPlans, featuredAvailablePlan, isSubscribed } = summary;
  const selectedPlan =
    availablePaidPlans.find((plan) => plan.id === (controlledPlanId ?? entry.planId)) ??
    featuredAvailablePlan ??
    availablePaidPlans[0];
  const actionPlan = isSubscribed ? activePlan : selectedPlan;
  const actionProps =
    typeof providedActions === 'function' ? providedActions(actionPlan) : providedActions;
  const planTitle = actionPlan?.display_name ?? CLOUD_PROVIDER_NAME;
  const headerTitle = actionPlan?.display_name ?? t('cloud.subscription');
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
  const highlights = display?.highlights.length
    ? display.highlights
    : isSubscribed
      ? []
      : [
          t('cloud.sheet.benefitModels'),
          ...(selectedPlan?.official_relay_included ? [t('cloud.sheet.benefitRemoteControl')] : []),
        ];
  const uniqueHighlights = [...new Set(highlights)];
  const price =
    (!actionProps?.storeChannel || actionProps?.allowPlanPriceFallback) &&
    actionPlan?.subscription_price
      ? formatSubscriptionPrice(actionPlan.subscription_price, language, t)
      : undefined;
  const isLoading = actionProps?.isBillingLoading;
  const resolvedPriceLabel = isLoading
    ? undefined
    : (actionProps?.priceOverrideLabel ?? price?.combinedLabel);
  const inlineBadge = Boolean(resolvedPriceLabel && badge && [...badge].length <= 10);
  const storeDescription =
    !isSubscribed && !contextualSubtitle ? actionProps?.storeDescription : undefined;
  const hasAllowance = summary.planAllowanceGroups.length > 0;
  const checkout = actionProps?.checkoutPanel;
  const hasModelAllowance = summary.planAllowanceGroups.some((group) =>
    group.models.some((model) => model.allowance !== undefined),
  );
  const quotaDetailsUrl = hasModelAllowance
    ? getQuotaDetailsUrl(summary.planAllowanceGroups, language)
    : undefined;

  return (
    <View
      className="flex-1 bg-card dark:bg-background"
      style={{ paddingTop: insets.top, paddingLeft: insets.left, paddingRight: insets.right }}
    >
      <View className="w-full max-w-2xl flex-row items-center gap-2 self-center px-4 py-2">
        <Button
          accessibilityLabel={t('common.close')}
          icon={<XIcon />}
          onPress={onClose}
          shape="pill"
          size="lg"
          testID="subscription-page-close"
          variant="tonal"
        />
        <Text
          accessibilityRole="header"
          className="min-w-0 flex-1 text-center text-[17px] font-semibold text-foreground"
          numberOfLines={1}
        >
          {headerTitle}
        </Text>
        <View className="w-12 shrink-0" />
      </View>

      <ScrollView
        className="flex-1"
        contentContainerClassName="w-full max-w-2xl self-center gap-6 px-5 pb-6 pt-3"
        contentInsetAdjustmentBehavior="never"
      >
        {checkout ? (
          checkout.body
        ) : (
          <>
            {!isSubscribed && availablePaidPlans.length > 1 ? (
              <View
                accessibilityRole="tablist"
                className="flex-row gap-1 rounded-full bg-secondary p-1"
              >
                {availablePaidPlans.map((plan) => {
                  const isSelected = plan.id === selectedPlan?.id;
                  return (
                    <Pressable
                      accessibilityLabel={plan.display_name}
                      accessibilityRole="tab"
                      accessibilityState={{ selected: isSelected }}
                      className={`min-h-11 min-w-0 flex-1 items-center justify-center rounded-full px-2 py-1 active:opacity-60 ${isSelected ? 'bg-card dark:bg-secondary-active' : ''}`}
                      key={plan.id}
                      onPress={() => {
                        if (controlledPlanId === undefined) setEntry({ ...entry, planId: plan.id });
                        onSelectPlan?.(plan.id);
                      }}
                    >
                      <Text
                        className={`text-center text-sm font-medium ${isSelected ? 'text-foreground' : 'text-muted-foreground'}`}
                      >
                        {plan.display_name}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            ) : null}

            {isLoading ||
            resolvedPriceLabel ||
            badge ||
            isSubscribed ||
            contextualSubtitle ||
            storeDescription ? (
              <View className="items-center gap-2 pt-2">
                {badge ? (
                  <View className="max-w-full rounded-full bg-brand/10 px-2.5 py-0.5">
                    <Text
                      className="text-xs font-medium text-brand"
                      numberOfLines={1}
                      testID={
                        inlineBadge
                          ? 'subscription-sheet-inline-badge'
                          : 'subscription-sheet-stacked-badge'
                      }
                    >
                      {badge}
                    </Text>
                  </View>
                ) : null}
                {isLoading ? (
                  <View
                    accessibilityElementsHidden
                    className="h-11 w-36 rounded-xl bg-secondary"
                    importantForAccessibility="no-hide-descendants"
                    testID="subscription-sheet-price-placeholder"
                  />
                ) : resolvedPriceLabel ? (
                  <Text className="text-center text-4xl font-bold tracking-tight text-foreground tabular-nums">
                    {resolvedPriceLabel}
                  </Text>
                ) : null}
                {isSubscribed ? (
                  <View className="flex-row items-center justify-center gap-1.5">
                    <View className="size-2 shrink-0 rounded-full bg-success" />
                    <Text className="shrink text-center text-sm leading-5 text-muted-foreground tabular-nums">
                      {expiryDate
                        ? t('cloud.sheet.activeUntil', { date: expiryDate })
                        : t('cloud.sheet.activeStatus')}
                    </Text>
                  </View>
                ) : contextualSubtitle ? (
                  <Text
                    className="text-center text-sm leading-5 text-muted-foreground"
                    numberOfLines={3}
                  >
                    {contextualSubtitle}
                  </Text>
                ) : storeDescription ? (
                  <Text
                    className="text-center text-xs leading-5 text-muted-foreground"
                    numberOfLines={2}
                  >
                    {storeDescription}
                  </Text>
                ) : null}
              </View>
            ) : null}

            {uniqueHighlights.length > 0 || hasAllowance ? (
              <View className="gap-5">
                {uniqueHighlights.length > 0 ? (
                  <View className="gap-3">
                    {uniqueHighlights.map((text) => (
                      <View className="flex-row items-start gap-2.5" key={text}>
                        <View className="h-6 justify-center">
                          <CheckIcon className="size-[18px] text-brand" />
                        </View>
                        <Text className="flex-1 text-base leading-6 text-foreground">{text}</Text>
                      </View>
                    ))}
                  </View>
                ) : null}

                {hasAllowance ? <PlanAllowanceList groups={summary.planAllowanceGroups} /> : null}
                {hasAllowance ? <PlanAllowanceNotes groups={summary.planAllowanceGroups} /> : null}
              </View>
            ) : null}
          </>
        )}
      </ScrollView>

      {!checkout || checkout.footer ? (
        <View
          className="bg-card px-5 pt-2 dark:bg-background"
          style={{ paddingBottom: Math.max(insets.bottom, 12) }}
        >
          <View className="w-full max-w-2xl self-center">
            {checkout ? (
              checkout.footer
            ) : (
              <SubscriptionSheetFooter
                actionProps={actionProps}
                agreed={entry.agreed}
                isSubscribed={isSubscribed}
                onToggleAgreement={() =>
                  setEntry((current) => ({ ...current, agreed: !current.agreed }))
                }
                plan={actionPlan}
                planTitle={planTitle}
                quotaDetailsUrl={quotaDetailsUrl}
              />
            )}
          </View>
        </View>
      ) : (
        <View style={{ height: insets.bottom }} />
      )}
    </View>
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
    <View className="gap-3">
      <Text accessibilityRole="header" className="text-lg font-semibold text-foreground">
        {hasRollingWindow || hasDailyWindow
          ? t('cloud.sheet.singleModelUsageLimits')
          : t('cloud.sheet.monthlyUsageLimits')}
      </Text>

      <View className="gap-4">
        {Array.from(columns, ([label, models]) => (
          <View className="gap-3.5" key={label}>
            {showWindowHeading ? (
              <Text className="text-[13px] font-medium text-muted-foreground">{label}</Text>
            ) : null}
            {models.map(({ id, catalogModel, displayName, allowance, ratio }) => {
              const amount = allowance && formatPlanModelAllowance(allowance, language, t);
              return (
                <View className="gap-2" key={id}>
                  <View className="flex-row items-center gap-2">
                    {catalogModel ? (
                      <ModelAvatar model={toCloudModelPreview(catalogModel)} size={22} />
                    ) : null}
                    <Text className="flex-1 text-base font-medium text-foreground">
                      {displayName}
                    </Text>
                    <Text className="shrink text-right text-[15px] font-medium text-muted-foreground tabular-nums">
                      {amount === undefined
                        ? t('cloud.usage.sharedQuota')
                        : allowance?.measurement_kind === 'requests'
                          ? amount
                          : t('cloud.sheet.usageMaximum', { amount })}
                    </Text>
                  </View>
                  {amount !== undefined && ratio !== undefined ? (
                    <View className="h-1.5 w-full overflow-hidden rounded-full bg-secondary">
                      <View
                        className="h-full rounded-full bg-brand"
                        style={{ width: `${Math.round(ratio * 100)}%` }}
                      />
                    </View>
                  ) : null}
                </View>
              );
            })}
          </View>
        ))}
      </View>
    </View>
  );
}

function PlanAllowanceNotes({ groups }: { groups: readonly CloudPlanAllowanceGroup[] }) {
  const { t } = useTranslation();
  const { hasRollingWindow, hasNonRollingAllowance } = summarizeAllowanceFlags(groups);
  if (!hasNonRollingAllowance && !hasRollingWindow) return null;

  return (
    <View className="gap-1.5">
      {hasNonRollingAllowance ? (
        <Text className="text-[13px] leading-5 text-muted-foreground">
          {t('cloud.sheet.monthlyAllowanceNote')}
        </Text>
      ) : null}
      {hasRollingWindow ? (
        <Text className="text-[13px] leading-5 text-muted-foreground">
          {t('cloud.sheet.rollingAllowanceNote')}
        </Text>
      ) : null}
    </View>
  );
}

function SubscriptionSheetFooter({
  actionProps,
  agreed,
  isSubscribed,
  onToggleAgreement,
  planTitle,
  plan,
  quotaDetailsUrl,
}: {
  actionProps?: SubscriptionSheetActionProps;
  agreed: boolean;
  isSubscribed: boolean;
  onToggleAgreement: () => void;
  planTitle: string;
  plan?: CloudPlanSummary;
  quotaDetailsUrl?: string;
}) {
  const { t, i18n } = useTranslation();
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
  const primaryLabel =
    actionProps?.primaryCtaLabel ??
    (isSubscribed
      ? t('cloud.sheet.manageSubscription')
      : t('cloud.sheet.subscribeToPlan', { plan: planTitle }));
  const footnote =
    actionProps?.legalFootnote ?? (isSubscribed ? t('cloud.sheet.manageFootnote') : undefined);
  const privacyUrl = getPrivacyPolicyUrl(i18n.resolvedLanguage ?? i18n.language);
  const showAppleTerms = actionProps?.storeChannel === 'app_store';
  const onRestore = !isSubscribed ? actionProps?.onRestore : undefined;
  const onWebCheckout = !isSubscribed ? actionProps?.onWebCheckout : undefined;
  const privacyLink = (
    <Text
      accessibilityRole="link"
      className="text-link underline"
      onPress={(event) => {
        event.stopPropagation();
        void openExternalUrl(privacyUrl);
      }}
    />
  );

  return (
    <View className="gap-2">
      {showPrimary ? (
        <Button
          disabled={isPrimaryDisabled}
          loading={actionProps?.isBillingLoading || actionProps?.isPrimaryBusy}
          onPress={() => {
            if (!isPrimaryDisabled) actionProps?.onPrimaryAction?.(plan);
          }}
          shape="pill"
          size="lg"
          testID="subscription-sheet-primary-cta"
          variant="default"
        >
          {primaryLabel}
        </Button>
      ) : null}
      {actionProps?.unavailableNotice ? (
        <Text
          accessibilityLiveRegion="polite"
          className="text-center text-xs text-muted-foreground"
        >
          {actionProps.unavailableNotice}
        </Text>
      ) : null}
      {footnote ? (
        <Text className="text-center text-xs text-muted-foreground">
          {footnote}
          {isSubscribed ? (
            <>
              {' · '}
              <Text
                accessibilityRole="link"
                className="text-link underline"
                onPress={() => void openExternalUrl(privacyUrl)}
              >
                {t('cloud.sheet.privacyPolicy')}
              </Text>
              {quotaDetailsUrl ? (
                <>
                  {' · '}
                  <Text
                    accessibilityRole="link"
                    className="text-link underline"
                    onPress={() => void openExternalUrl(quotaDetailsUrl)}
                    testID="subscription-quota-details-link"
                  >
                    {t('cloud.sheet.quotaDetailsLink')}
                  </Text>
                </>
              ) : null}
            </>
          ) : null}
        </Text>
      ) : null}
      {showAgreement ? (
        <View className="flex-row flex-wrap items-center justify-center gap-x-2">
          <Pressable
            accessibilityRole="radio"
            accessibilityState={{ checked: agreed, disabled: actionsBusy }}
            className="min-h-9 max-w-full flex-row items-center justify-center gap-2 active:opacity-60"
            disabled={actionsBusy}
            hitSlop={4}
            onPress={onToggleAgreement}
            testID="subscription-agreement-toggle"
          >
            <SelectionIndicator control="radio" disabled={actionsBusy} selected={agreed} />
            <Text className="shrink text-xs text-muted-foreground">
              {showAppleTerms ? (
                <Trans
                  components={{
                    privacy: privacyLink,
                    terms: (
                      <Text
                        accessibilityRole="link"
                        className="text-link underline"
                        onPress={(event) => {
                          event.stopPropagation();
                          void openExternalUrl(APPLE_TERMS_URL);
                        }}
                      />
                    ),
                  }}
                  i18nKey="cloud.sheet.consentWithAppleTerms"
                  t={t}
                />
              ) : (
                <Trans
                  components={{ privacy: privacyLink }}
                  i18nKey="cloud.sheet.consentWithPrivacy"
                  t={t}
                />
              )}
            </Text>
          </Pressable>
          {quotaDetailsUrl ? (
            <>
              <Text className="text-xs text-muted-foreground">·</Text>
              <Pressable
                accessibilityRole="link"
                accessibilityState={{ disabled: actionsBusy }}
                className="min-h-9 justify-center active:opacity-60"
                disabled={actionsBusy}
                hitSlop={4}
                onPress={() => void openExternalUrl(quotaDetailsUrl)}
                testID="subscription-quota-details-link"
              >
                <Text className="text-xs text-link underline">
                  {t('cloud.sheet.quotaDetailsLink')}
                </Text>
              </Pressable>
            </>
          ) : null}
        </View>
      ) : null}
      {onRestore || onWebCheckout ? (
        <View className="flex-row flex-wrap items-center justify-center gap-x-2">
          {onRestore ? (
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ busy: actionProps?.isRestoreBusy, disabled: actionsBusy }}
              className="min-h-9 justify-center active:opacity-60"
              disabled={actionsBusy}
              hitSlop={4}
              onPress={onRestore}
              testID="subscription-sheet-restore"
            >
              <Text className="text-xs text-muted-foreground">
                {t('cloud.sheet.restorePurchases')}
              </Text>
            </Pressable>
          ) : null}
          {onRestore && onWebCheckout ? (
            <Text className="text-xs text-muted-foreground">·</Text>
          ) : null}
          {onWebCheckout ? (
            <Pressable
              accessibilityRole="link"
              accessibilityState={{ disabled: actionsBusy }}
              className="min-h-9 justify-center active:opacity-60"
              disabled={actionsBusy}
              hitSlop={4}
              onPress={onWebCheckout}
              testID="subscription-sheet-secondary-cta"
            >
              <Text className="text-xs text-muted-foreground">
                {t('cloud.billing.subscribeWeb')}
              </Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}
