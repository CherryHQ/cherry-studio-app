import CheckIcon from '@cherrystudio/app-icons/icons/check';
import ExternalLinkIcon from '@cherrystudio/app-icons/icons/external-link';
import { BottomSheet, Button, Image } from '@cherrystudio/ui/components';
import { type ReactNode, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, ScrollView, Text, View } from 'react-native';

import { getAppLogo } from '@/frontend/appShell/branding';
import { ModelAvatar } from '@/frontend/components/Avatar';
import type { AccountState } from '@/shared/contracts/account';
import { CLOUD_PROVIDER_NAME } from '@/shared/contracts/cloud';

import { toCloudModelPreview } from './cloudModelPreview';
import { formatSubscriptionPrice } from './cloudQuotaFormatting';
import type { CloudPlanSummary, CloudSubscriptionSummary } from './cloudSubscriptionSummary';
import type { SubscriptionSheetRequest } from './subscriptionSheetStore';

export type SubscriptionSheetActionProps = Readonly<{
  primaryCtaLabel?: string;
  secondaryCtaLabel?: string;
  isSecondaryDisabled?: boolean;
  isSecondaryBusy?: boolean;
  onSecondaryAction?: (selectedPlan: CloudPlanSummary | undefined) => void;
  checkoutPanel?: ReactNode;
  showExternalIcon?: boolean;
  channelSummaryLabel?: string;
  legalFootnote?: string;
  showRestore?: boolean;
  isPrimaryDisabled?: boolean;
  isPrimaryBusy?: boolean;
  isRestoreBusy?: boolean;
  unavailableNotice?: string;
  priceOverrideLabel?: string;
  onPrimaryAction?: (selectedPlan: CloudPlanSummary | undefined) => void;
  onRestore?: () => void;
}>;

type SubscriptionSheetProps = {
  open: boolean;
  onClose: () => void;
  request: SubscriptionSheetRequest | null;
  summary: CloudSubscriptionSummary;
  selectedPlanId?: string;
  onSelectPlan?: (planId: string) => void;
  account: Pick<AccountState, 'isSignedIn' | 'isEnterprise' | 'isBusy'>;
  actionProps?:
    | SubscriptionSheetActionProps
    | ((plan: CloudPlanSummary | undefined) => SubscriptionSheetActionProps);
  onSignIn?: () => void;
};

const MAX_VISIBLE_MODELS = 5;
const MODEL_PILL_CLASS =
  'max-w-full flex-row items-center gap-1.5 rounded-full border border-border bg-secondary px-2.5 py-1';

export function SubscriptionSheet({
  open,
  onClose,
  request,
  summary,
  selectedPlanId: controlledPlanId,
  onSelectPlan,
  account,
  actionProps: providedActions,
  onSignIn,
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
  const planTitle = activePlan?.display_name ?? selectedPlan?.display_name ?? CLOUD_PROVIDER_NAME;
  const expiryTime = summary.activeExpiresAt ? Date.parse(summary.activeExpiresAt) : NaN;
  const expiryDate = Number.isFinite(expiryTime)
    ? new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium' }).format(expiryTime)
    : undefined;

  return (
    <BottomSheet
      bodyInset="none"
      closeAction={{ accessibilityLabel: t('common.close') }}
      dismissible
      footer={
        <SubscriptionSheetFooter
          account={account}
          actionProps={actionProps}
          activePlan={activePlan}
          expiryDate={expiryDate}
          isSubscribed={isSubscribed}
          onSignIn={onSignIn}
          planTitle={planTitle}
          selectedPlan={selectedPlan}
        />
      }
      headerAction={
        actionProps?.showRestore && account.isSignedIn && actionProps.onRestore ? (
          <Button
            disabled={actionProps.isPrimaryBusy}
            loading={actionProps.isRestoreBusy}
            onPress={actionProps.onRestore}
            size="sm"
            testID="subscription-sheet-restore"
            variant="ghost"
          >
            <Button.Label>{t('cloud.sheet.restorePurchases')}</Button.Label>
          </Button>
        ) : undefined
      }
      onClose={onClose}
      open={open}
      size="large"
    >
      <ScrollView
        className="flex-1"
        contentContainerClassName="gap-3.5 px-4 pb-4 pt-1"
        showsVerticalScrollIndicator={false}
      >
        <View className="items-center gap-1.5 px-2 pb-1">
          <View className="size-10 overflow-hidden rounded-xl border border-border bg-secondary">
            <Image accessibilityIgnoresInvertColors className="size-10" source={getAppLogo()} />
          </View>
          <Text
            accessibilityRole="header"
            className="text-center text-2xl font-bold text-foreground"
          >
            {planTitle}
          </Text>
          {request?.modelName ? (
            <Text className="text-center text-sm text-muted-foreground">
              {t('cloud.sheet.unlockModelSubtitle', { model: request.modelName })}
            </Text>
          ) : isSubscribed ? (
            <View className="flex-row items-center justify-center gap-1.5">
              <View className="size-2 shrink-0 rounded-full bg-success" />
              <Text className="shrink text-center text-sm text-muted-foreground">
                {expiryDate
                  ? t('cloud.sheet.activeUntil', { date: expiryDate })
                  : t('cloud.sheet.activeStatus')}
              </Text>
            </View>
          ) : (
            <Text className="text-center text-sm text-muted-foreground">
              {t('cloud.sheet.upgradeSubtitle')}
            </Text>
          )}
        </View>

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
                  className={`min-h-9 min-w-0 flex-1 items-center justify-center rounded-full px-2 py-1 active:opacity-60 ${isSelected ? 'bg-card' : ''}`}
                  key={plan.id}
                  onPress={() => {
                    setSelection({ request, id: plan.id });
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

        <View className="gap-3.5 rounded-2xl border border-border bg-card p-4">
          <View className="gap-0.5">
            <Text className="text-lg font-bold text-foreground">
              {t('cloud.sheet.featureHeadline')}
            </Text>
            <Text className="text-sm text-muted-foreground">
              {t('cloud.sheet.featureSubheadline')}
            </Text>
          </View>
          {includedModels.length > 0 ? (
            <View className="flex-row flex-wrap gap-1.5">
              {includedModels.slice(0, MAX_VISIBLE_MODELS).map((model) => (
                <View className={MODEL_PILL_CLASS} key={model.id}>
                  <ModelAvatar model={toCloudModelPreview(model)} size={16} />
                  <Text className="shrink text-xs font-medium text-foreground" numberOfLines={1}>
                    {model.display_name}
                  </Text>
                </View>
              ))}
              {includedModels.length > MAX_VISIBLE_MODELS ? (
                <View className={MODEL_PILL_CLASS}>
                  <Text className="text-xs font-medium text-foreground">
                    +
                    {new Intl.NumberFormat(i18n.language).format(
                      includedModels.length - MAX_VISIBLE_MODELS,
                    )}
                  </Text>
                </View>
              ) : null}
            </View>
          ) : null}
          <View className="h-px bg-border" />
          <View className="gap-2">
            <Text className="text-xs font-medium text-muted-foreground">
              {t('cloud.sheet.coreBenefits')}
            </Text>
            <SubscriptionBenefit>{t('cloud.sheet.benefitDualPool')}</SubscriptionBenefit>
            <SubscriptionBenefit>{t('cloud.sheet.benefitCrossDevice')}</SubscriptionBenefit>
            <SubscriptionBenefit>{t('cloud.sheet.benefitManageAnytime')}</SubscriptionBenefit>
          </View>
        </View>
      </ScrollView>
    </BottomSheet>
  );
}

function SubscriptionBenefit({ children }: { children: string }) {
  return (
    <View className="flex-row items-start gap-2.5">
      <CheckIcon className="mt-0.5 size-4 shrink-0 text-foreground" />
      <Text className="flex-1 text-sm text-foreground">{children}</Text>
    </View>
  );
}

function SubscriptionSheetFooter({
  account,
  actionProps,
  activePlan,
  expiryDate,
  isSubscribed,
  onSignIn,
  planTitle,
  selectedPlan,
}: Pick<SubscriptionSheetProps, 'account' | 'onSignIn'> & {
  actionProps?: SubscriptionSheetActionProps;
  activePlan?: CloudPlanSummary;
  expiryDate?: string;
  isSubscribed: boolean;
  planTitle: string;
  selectedPlan?: CloudPlanSummary;
}) {
  const { t, i18n } = useTranslation();
  if (!account.isSignedIn) {
    return (
      <View className="gap-2.5">
        <Button
          disabled={!onSignIn}
          loading={account.isBusy}
          onPress={onSignIn}
          shape="pill"
          size="lg"
          testID="subscription-sheet-signin"
          variant="default"
        >
          {t('account.login.signIn')}
        </Button>
        <Text className="text-center text-xs text-muted-foreground">
          {t('cloud.sheet.signInFootnote')}
        </Text>
      </View>
    );
  }

  if (actionProps?.checkoutPanel !== undefined) return actionProps.checkoutPanel;

  const plan = isSubscribed ? activePlan : selectedPlan;
  const price = plan?.subscription_price
    ? formatSubscriptionPrice(plan.subscription_price, i18n.language, t)
    : undefined;
  const priceLabel = actionProps?.priceOverrideLabel ?? price?.combinedLabel;
  const showPrimary =
    !isSubscribed || !actionProps?.isPrimaryDisabled || actionProps.onPrimaryAction;
  const isPrimaryDisabled =
    actionProps?.isPrimaryDisabled ||
    actionProps?.isRestoreBusy ||
    (!isSubscribed && !selectedPlan && !actionProps?.onPrimaryAction);
  const isSecondaryDisabled =
    actionProps?.isSecondaryDisabled ||
    actionProps?.isPrimaryBusy ||
    actionProps?.isRestoreBusy ||
    !plan;
  const primaryLabel =
    actionProps?.primaryCtaLabel ??
    (isSubscribed
      ? t('cloud.sheet.manageSubscription')
      : t('cloud.sheet.upgradeToPlan', { plan: planTitle }));
  const footnote =
    actionProps?.legalFootnote ??
    (isSubscribed ? t('cloud.sheet.manageFootnote') : t('cloud.sheet.legalFootnote'));

  return (
    <View className="gap-2.5">
      {isSubscribed ? (
        <View className="flex-row items-center justify-between gap-3 rounded-2xl border border-border bg-card px-4 py-3">
          <Text className="shrink text-sm text-muted-foreground">
            {actionProps?.channelSummaryLabel ?? t('cloud.sheet.currentPlan')}
          </Text>
          <View className="shrink items-end">
            <Text className="text-right font-medium text-foreground tabular-nums">
              {priceLabel ?? activePlan?.display_name ?? CLOUD_PROVIDER_NAME}
            </Text>
            {expiryDate ? (
              <Text className="text-right text-xs text-muted-foreground tabular-nums">
                {t('cloud.sheet.expiresOn', { date: expiryDate })}
              </Text>
            ) : null}
          </View>
        </View>
      ) : (
        <View className="flex-row items-center justify-between gap-3 rounded-2xl border-2 border-foreground bg-card px-4 py-3">
          <Text className="min-w-0 flex-1 font-medium text-foreground">
            {price?.intervalLabel ?? (priceLabel ? planTitle : t('cloud.sheet.pricingUnavailable'))}
          </Text>
          {priceLabel ? (
            <Text className="shrink text-right text-lg font-bold text-foreground tabular-nums">
              {priceLabel}
            </Text>
          ) : null}
        </View>
      )}
      {showPrimary ? (
        <Button
          disabled={isPrimaryDisabled}
          icon={
            actionProps?.showExternalIcon && !isPrimaryDisabled ? <ExternalLinkIcon /> : undefined
          }
          loading={actionProps?.isPrimaryBusy}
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
      {actionProps?.secondaryCtaLabel && actionProps.onSecondaryAction ? (
        <Button
          disabled={isSecondaryDisabled}
          loading={actionProps.isSecondaryBusy}
          onPress={() => {
            if (!isSecondaryDisabled) actionProps.onSecondaryAction?.(plan);
          }}
          shape="pill"
          testID="subscription-sheet-secondary-cta"
          variant="outline"
        >
          {actionProps.secondaryCtaLabel}
        </Button>
      ) : null}
      {showPrimary || actionProps?.unavailableNotice ? (
        <Text
          accessibilityLiveRegion="polite"
          className="text-center text-xs text-muted-foreground"
        >
          {actionProps?.unavailableNotice ?? footnote}
        </Text>
      ) : null}
    </View>
  );
}
