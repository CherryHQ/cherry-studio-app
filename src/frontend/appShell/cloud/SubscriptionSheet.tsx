import CheckIcon from '@cherrystudio/app-icons/icons/check';
import { BottomSheet, Button, Image } from '@cherrystudio/ui/components';
import { type ReactNode, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, Text, View } from 'react-native';

import { getAppLogo } from '@/frontend/appShell/branding';
import { getPrivacyPolicyUrl } from '@/frontend/appShell/privacy';
import { ModelAvatar } from '@/frontend/components/Avatar';
import { openExternalUrl } from '@/frontend/utils/openExternalUrl';
import { CLOUD_PROVIDER_NAME, type CloudStoreProvider } from '@/shared/contracts/cloud';

import { toCloudModelPreview } from './cloudModelPreview';
import {
  formatCloudNumber,
  formatMediumDate,
  formatSubscriptionPrice,
} from './cloudQuotaFormatting';
import {
  type CloudPlanSummary,
  type CloudSubscriptionSummary,
  resolveCloudPlanDisplay,
} from './cloudSubscriptionSummary';
import type { SubscriptionSheetRequest } from './subscriptionSheetStore';

export type SubscriptionPaymentMethodOption = Readonly<{
  id: 'alipay_app' | 'wechat_app';
  label: string;
}>;

export type SubscriptionSheetActionProps = Readonly<{
  primaryCtaLabel?: string;
  checkoutPanel?: { body: ReactNode; footer?: ReactNode };
  storeChannel?: CloudStoreProvider;
  paymentMethods?: readonly SubscriptionPaymentMethodOption[];
  selectedPaymentMethod?: 'alipay_app' | 'wechat_app';
  onSelectPaymentMethod?: (method: 'alipay_app' | 'wechat_app') => void;
  isBillingLoading?: boolean;
  legalFootnote?: string;
  isPrimaryDisabled?: boolean;
  isPrimaryBusy?: boolean;
  isRestoreBusy?: boolean;
  unavailableNotice?: string;
  priceOverrideLabel?: string;
  storeDescription?: string;
  storeIntervalLabel?: string;
  onPrimaryAction?: (selectedPlan: CloudPlanSummary | undefined) => void;
  onRestore?: () => void;
  onWebCheckout?: () => void;
}>;

type SubscriptionSheetProps = {
  open: boolean;
  onClose: () => void;
  onClosed?: () => void;
  request: SubscriptionSheetRequest | null;
  summary: CloudSubscriptionSummary;
  selectedPlanId?: string;
  onSelectPlan?: (planId: string) => void;
  actionProps?:
    | SubscriptionSheetActionProps
    | ((plan: CloudPlanSummary | undefined) => SubscriptionSheetActionProps);
};

const APPLE_TERMS_URL = 'https://www.apple.com/legal/internet-services/itunes/dev/stdeula/';
const MAX_VISIBLE_MODELS = 5;
const MODEL_PILL_CLASS =
  'max-w-full flex-row items-center gap-1.5 rounded-full border border-border bg-secondary px-2.5 py-1';

export function SubscriptionSheet({
  open,
  onClose,
  onClosed,
  request,
  summary,
  selectedPlanId: controlledPlanId,
  onSelectPlan,
  actionProps: providedActions,
}: SubscriptionSheetProps) {
  const { t, i18n } = useTranslation();
  const [selection, setSelection] = useState<{
    request: SubscriptionSheetRequest | null;
    id: string;
  }>();
  if (selection && (!open || selection.request !== request)) {
    setSelection(undefined);
  }

  const { activePlan, availablePaidPlans, featuredAvailablePlan, includedModels, isSubscribed } =
    summary;
  const preferredPlanId = request?.planId ?? featuredAvailablePlan?.id;
  const selectedPlanId =
    controlledPlanId ?? (selection?.request === request ? selection.id : preferredPlanId);
  const selectedPlan =
    availablePaidPlans.find((plan) => plan.id === selectedPlanId) ??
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
  const display = isSubscribed
    ? undefined
    : resolveCloudPlanDisplay(selectedPlan?.display, language);
  const subtitle =
    !isSubscribed &&
    request?.modelName &&
    (!request.modelId || selectedPlan?.models?.some((model) => model.id === request.modelId))
      ? t('cloud.sheet.unlockModelSubtitle', { model: request.modelName })
      : display?.subtitle;
  const badge = display?.badge;
  const highlightCounts = new Map<string, number>();
  const highlightItems = (display?.highlights ?? []).map((text) => {
    const count = (highlightCounts.get(text) ?? 0) + 1;
    highlightCounts.set(text, count);
    return { key: `${text}:${count}`, text };
  });
  const price =
    !actionProps?.storeChannel && actionPlan?.subscription_price
      ? formatSubscriptionPrice(actionPlan.subscription_price, language, t)
      : undefined;
  const isLoading = actionProps?.isBillingLoading;
  const priceLabel = isLoading
    ? undefined
    : (actionProps?.priceOverrideLabel ?? price?.combinedLabel);
  const offerLabel = isSubscribed
    ? t('cloud.sheet.currentPlan')
    : (actionProps?.storeIntervalLabel ?? price?.intervalLabel ?? planTitle);
  const inlineBadge = Boolean(priceLabel && badge && [...badge].length <= 10);
  const storeDescription = !isSubscribed && !subtitle ? actionProps?.storeDescription : undefined;
  const hasOfferDetails = Boolean(priceLabel || badge || isLoading || storeDescription);
  const checkout = actionProps?.checkoutPanel;

  return (
    <BottomSheet
      dismissible
      footer={
        checkout ? (
          checkout.footer
        ) : (
          <SubscriptionSheetFooter
            actionProps={actionProps}
            isSubscribed={isSubscribed}
            plan={actionPlan}
            planTitle={planTitle}
          />
        )
      }
      onClose={onClose}
      onClosed={onClosed}
      open={open}
      size="content"
    >
      <View className="gap-3.5 px-4 pb-4 pt-2">
        {!checkout ? (
          <View className="items-center gap-2.5 px-2 pb-1">
            <View className="size-12 overflow-hidden rounded-xl border border-border bg-secondary">
              <Image accessibilityIgnoresInvertColors className="size-full" source={getAppLogo()} />
            </View>
            <View className="w-full items-center gap-1">
              <Text
                accessibilityRole="header"
                className="text-center text-2xl font-bold text-foreground"
              >
                {planTitle}
              </Text>
              {isSubscribed ? (
                <View className="flex-row items-center justify-center gap-1.5">
                  <View className="size-2 shrink-0 rounded-full bg-success" />
                  <Text className="shrink text-center text-sm text-muted-foreground">
                    {expiryDate
                      ? t('cloud.sheet.activeUntil', { date: expiryDate })
                      : t('cloud.sheet.activeStatus')}
                  </Text>
                </View>
              ) : subtitle ? (
                <Text className="text-center text-sm text-muted-foreground" numberOfLines={3}>
                  {subtitle}
                </Text>
              ) : null}
            </View>
          </View>
        ) : null}

        {!checkout && !isSubscribed && availablePaidPlans.length > 1 ? (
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
                  className={`min-h-9 min-w-0 flex-1 items-center justify-center rounded-full px-2 py-1 active:opacity-60 ${isSelected ? 'bg-card' : ''}`}
                  key={plan.id}
                  onPress={() => {
                    if (controlledPlanId === undefined) setSelection({ request, id: plan.id });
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

        {checkout ? (
          checkout.body
        ) : hasOfferDetails || highlightItems.length > 0 || includedModels.length > 0 ? (
          <View className="gap-3 rounded-2xl border border-border bg-card p-4">
            {priceLabel ? (
              <View className="flex-row items-center justify-between gap-3">
                <View className="min-w-0 flex-1 flex-row flex-wrap items-center gap-1.5">
                  <Text className="shrink text-sm font-medium text-muted-foreground">
                    {offerLabel}
                  </Text>
                  {inlineBadge ? (
                    <View className="max-w-full rounded-full bg-foreground px-2 py-0.5">
                      <Text
                        className="text-[11px] font-semibold text-background"
                        numberOfLines={1}
                        testID="subscription-sheet-inline-badge"
                      >
                        {badge}
                      </Text>
                    </View>
                  ) : null}
                </View>
                <Text className="shrink-0 text-right text-lg font-bold text-foreground tabular-nums">
                  {priceLabel}
                </Text>
              </View>
            ) : isLoading ? (
              <View
                accessibilityElementsHidden
                className="flex-row items-center justify-between"
                importantForAccessibility="no-hide-descendants"
                testID="subscription-sheet-price-placeholder"
              >
                <View className="h-3.5 w-16 rounded-full bg-secondary" />
                <View className="h-6 w-24 rounded-full bg-secondary" />
              </View>
            ) : null}
            {badge && !inlineBadge ? (
              <View className="max-w-full self-start rounded-full bg-secondary px-2 py-0.5">
                <Text
                  className="text-[11px] font-medium text-foreground"
                  numberOfLines={1}
                  testID="subscription-sheet-stacked-badge"
                >
                  {badge}
                </Text>
              </View>
            ) : null}
            {storeDescription ? (
              <Text className="text-xs text-muted-foreground" numberOfLines={2}>
                {storeDescription}
              </Text>
            ) : null}
            {highlightItems.length > 0 ? (
              <>
                {hasOfferDetails ? <View className="h-px bg-border/60" /> : null}
                <View className="gap-2.5">
                  {highlightItems.map((item) => (
                    <View className="flex-row items-start gap-2.5" key={item.key}>
                      <View className="mt-0.5 size-4 items-center justify-center rounded-full bg-secondary">
                        <CheckIcon className="size-3 text-foreground" />
                      </View>
                      <Text className="flex-1 text-sm text-foreground">{item.text}</Text>
                    </View>
                  ))}
                </View>
              </>
            ) : null}
            {includedModels.length > 0 ? (
              <>
                {hasOfferDetails || highlightItems.length > 0 ? (
                  <View className="h-px bg-border/60" />
                ) : null}
                <Text className="text-xs font-medium text-muted-foreground">
                  {t('cloud.usage.includedModels')}
                </Text>
                <View className="flex-row flex-wrap gap-1.5">
                  {includedModels.slice(0, MAX_VISIBLE_MODELS).map((model) => (
                    <View className={MODEL_PILL_CLASS} key={model.id}>
                      <ModelAvatar model={toCloudModelPreview(model)} size={16} />
                      <Text
                        className="shrink text-xs font-medium text-foreground"
                        numberOfLines={1}
                      >
                        {model.display_name}
                      </Text>
                    </View>
                  ))}
                  {includedModels.length > MAX_VISIBLE_MODELS ? (
                    <View className={MODEL_PILL_CLASS}>
                      <Text className="text-xs font-medium text-foreground">
                        +{formatCloudNumber(includedModels.length - MAX_VISIBLE_MODELS, language)}
                      </Text>
                    </View>
                  ) : null}
                </View>
              </>
            ) : null}
          </View>
        ) : null}
        {!checkout &&
        !isSubscribed &&
        actionProps?.paymentMethods &&
        actionProps.paymentMethods.length > 1 ? (
          <View className="gap-1.5">
            <Text className="px-1 text-xs font-medium text-muted-foreground">
              {t('cloud.billing.paymentMethodLabel')}
            </Text>
            <View
              accessibilityRole="radiogroup"
              className="flex-row gap-1 rounded-full bg-secondary p-1"
              testID="subscription-payment-method-selector"
            >
              {actionProps.paymentMethods.map((method) => {
                const isSelected = method.id === actionProps.selectedPaymentMethod;
                return (
                  <Pressable
                    accessibilityLabel={method.label}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: isSelected }}
                    className={`min-h-11 min-w-0 flex-1 items-center justify-center rounded-full px-3 py-1.5 active:opacity-60 ${isSelected ? 'bg-card' : ''}`}
                    key={method.id}
                    onPress={() => actionProps.onSelectPaymentMethod?.(method.id)}
                    testID={`subscription-payment-method-${method.id}`}
                  >
                    <Text
                      className={`text-center text-sm font-medium ${isSelected ? 'text-foreground' : 'text-muted-foreground'}`}
                    >
                      {method.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>
        ) : null}
      </View>
    </BottomSheet>
  );
}

function SubscriptionSheetFooter({
  actionProps,
  isSubscribed,
  planTitle,
  plan,
}: {
  actionProps?: SubscriptionSheetActionProps;
  isSubscribed: boolean;
  planTitle: string;
  plan?: CloudPlanSummary;
}) {
  const { t, i18n } = useTranslation();
  const showPrimary =
    !isSubscribed || !actionProps?.isPrimaryDisabled || Boolean(actionProps?.onPrimaryAction);
  const isPrimaryDisabled =
    actionProps?.isPrimaryDisabled ||
    actionProps?.isRestoreBusy ||
    (!isSubscribed && !plan && !actionProps?.onPrimaryAction);
  const primaryLabel =
    actionProps?.primaryCtaLabel ??
    (isSubscribed
      ? t('cloud.sheet.manageSubscription')
      : t('cloud.sheet.upgradeToPlan', { plan: planTitle }));
  const footnote =
    actionProps?.legalFootnote ?? (isSubscribed ? t('cloud.sheet.manageFootnote') : undefined);
  const actionsBusy = actionProps?.isPrimaryBusy || actionProps?.isRestoreBusy;
  const privacyUrl = getPrivacyPolicyUrl(i18n.resolvedLanguage ?? i18n.language);
  const showAppleTerms = !isSubscribed && actionProps?.storeChannel === 'app_store';
  const onRestore = !isSubscribed ? actionProps?.onRestore : undefined;
  const onWebCheckout = !isSubscribed ? actionProps?.onWebCheckout : undefined;

  return (
    <View className="gap-2.5">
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
      {footnote && !isSubscribed ? (
        <Text className="text-center text-xs text-muted-foreground">{footnote}</Text>
      ) : null}
      <View className="flex-row flex-wrap items-center justify-center gap-x-2 gap-y-1">
        {footnote && isSubscribed ? (
          <Text className="shrink text-center text-xs text-muted-foreground">
            {footnote}
            {' · '}
            <Text
              accessibilityRole="link"
              className="underline"
              onPress={() => void openExternalUrl(privacyUrl)}
            >
              {t('cloud.sheet.privacyPolicy')}
            </Text>
          </Text>
        ) : (
          <>
            {onWebCheckout ? (
              <>
                <Pressable
                  accessibilityRole="link"
                  className="active:opacity-60"
                  disabled={actionsBusy}
                  hitSlop={6}
                  onPress={onWebCheckout}
                  testID="subscription-sheet-secondary-cta"
                >
                  <Text className="text-xs text-muted-foreground">
                    {t('cloud.billing.subscribeWeb')}
                  </Text>
                </Pressable>
                <Text className="text-xs text-muted-foreground">·</Text>
              </>
            ) : null}
            {onRestore ? (
              <>
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ busy: actionProps?.isRestoreBusy, disabled: actionsBusy }}
                  className="active:opacity-60"
                  disabled={actionsBusy}
                  hitSlop={6}
                  onPress={onRestore}
                  testID="subscription-sheet-restore"
                >
                  <Text className="text-xs text-muted-foreground">
                    {t('cloud.sheet.restorePurchases')}
                  </Text>
                </Pressable>
                <Text className="text-xs text-muted-foreground">·</Text>
              </>
            ) : null}
            <Text
              accessibilityRole="link"
              className="text-xs text-muted-foreground underline"
              onPress={() => void openExternalUrl(privacyUrl)}
            >
              {t('cloud.sheet.privacyPolicy')}
            </Text>
            {showAppleTerms ? (
              <>
                <Text className="text-xs text-muted-foreground">·</Text>
                <Text
                  accessibilityRole="link"
                  className="text-xs text-muted-foreground underline"
                  onPress={() => void openExternalUrl(APPLE_TERMS_URL)}
                >
                  {t('cloud.sheet.termsOfUse')}
                </Text>
              </>
            ) : null}
          </>
        )}
      </View>
    </View>
  );
}
