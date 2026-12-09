import RefreshCwIcon from '@cherrystudio/app-icons/icons/refresh-cw';
import { Button, ContentState, Image, Section } from '@cherrystudio/ui/components';
import { Redirect, useFocusEffect, useRouter } from 'expo-router';
import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { AppState, Platform, Text, View } from 'react-native';

import { accountSignInHref, useAccount } from '@/frontend/appShell/account';
import { getAppLogo } from '@/frontend/appShell/branding';
import {
  canShowCloudUpgradeEntries,
  formatQuotaPercent,
  formatQuotaResetLabel,
  formatQuotaWindow,
  openSubscriptionSheet,
  selectCloudSubscriptionSummary,
  toCloudModelPreview,
  type CloudQuotaWindowEntry,
} from '@/frontend/appShell/cloud';
import { formatMediumDate } from '@/frontend/appShell/cloud/cloudQuotaFormatting';
import { CloudModelLock } from '@/frontend/components/CloudModelLock';
import { useCloud } from '@/frontend/hooks/useCloud';
import { CLOUD_PROVIDER_NAME } from '@/shared/contracts/cloud';
import { isEnterpriseProfile } from '@/shared/data/activeProfile';

import { SettingsScrollPage } from '../components/SettingsScrollPage';
import { ProviderModelRow } from '../provider/models/components/ProviderModelRow';

const USAGE_PATH = '/settings/usage';

export function CloudUsageScreen() {
  const { t, i18n } = useTranslation();
  const router = useRouter();
  const { cloud, state } = useCloud();
  const { state: account } = useAccount();
  const isEnterprise = isEnterpriseProfile() || account.isEnterprise;
  const isRestoring = account.isRestoringSession || account.isRestoringCommunitySession;
  const refresh = useCallback(() => {
    if (!isEnterprise && !isRestoring) void cloud.refreshProvider().catch(() => {});
  }, [cloud, isEnterprise, isRestoring]);
  useFocusEffect(
    useCallback(() => {
      if (isEnterprise || isRestoring) return;
      const refreshIfStale = () => {
        void cloud.refresh('if-stale').catch(() => {});
        void cloud.refreshBillingMethods?.('if-stale').catch(() => {});
      };
      refreshIfStale();
      const subscription = AppState.addEventListener('change', (appState) => {
        if (appState === 'active') refreshIfStale();
      });
      return () => subscription.remove();
    }, [cloud, isEnterprise, isRestoring]),
  );

  const summary = selectCloudSubscriptionSummary(state, { isEnterprise });
  const canShowUpgrade = canShowCloudUpgradeEntries({
    platform: Platform.OS,
    distributionChannel: state.distributionChannel,
    billingState: state.billing,
  });
  const hasActiveAccount = state.account?.account.status === 'active';
  const hasUsageData = summary.activeQuotaWindows.length > 0 || state.models.length > 0;
  const isLoading =
    isRestoring || (account.isSignedIn && state.phase === 'loading' && !hasUsageData);
  const failed = state.phase === 'error' || state.guestCatalog === 'error';
  const displayModels = summary.includedModels;
  const targetPlanName = summary.featuredAvailablePlan?.display_name ?? CLOUD_PROVIDER_NAME;
  const requiresSignIn = state.accountIssue === 'reauth_required';
  const expiry = summary.activeExpiresAt ? Date.parse(summary.activeExpiresAt) : NaN;
  const expiryDate = Number.isFinite(expiry)
    ? formatMediumDate(expiry, i18n.resolvedLanguage ?? i18n.language)
    : undefined;

  if (isEnterprise) return <Redirect href="/settings" />;

  return (
    <SettingsScrollPage
      contentClassName="gap-6"
      headerProps={{
        title: t('cloud.subscription'),
        rightActions: [
          {
            accessibilityLabel: t('settings.provider.models.syncTitle'),
            disabled: isLoading || state.isRefreshing,
            icon: RefreshCwIcon,
            key: 'refresh-cloud-usage',
            nativeIcon: require('@/assets/header-toolbar/refresh-cw.png'),
            onPress: refresh,
            type: 'icon',
          },
        ],
      }}
    >
      {isLoading ? (
        <ContentState.Loading title={t('cloud.usage.loading')} />
      ) : !account.isSignedIn && !hasActiveAccount ? (
        <ContentState.Empty
          description={t('cloud.usage.signInDescription')}
          primaryAction={{
            children: t('account.login.signIn'),
            onPress: () => router.push(accountSignInHref(USAGE_PATH)),
          }}
          title={t('cloud.usage.signInTitle')}
        />
      ) : Boolean(state.accountIssue) || (failed && !hasUsageData) ? (
        <ContentState.Error
          primaryAction={
            state.accountIssue === 'account_disabled'
              ? undefined
              : {
                  children: t(requiresSignIn ? 'account.login.reSignIn' : 'common.retry'),
                  disabled: state.isRefreshing,
                  onPress: requiresSignIn
                    ? () =>
                        router.push(
                          accountSignInHref(USAGE_PATH, {
                            purpose: 'sign-in',
                            cancelTo: USAGE_PATH,
                          }),
                        )
                    : refresh,
                }
          }
          title={t(
            state.accountIssue === 'account_disabled'
              ? 'cloud.accountDisabled'
              : requiresSignIn
                ? 'cloud.sessionExpired'
                : 'cloud.usage.loadFailed',
          )}
        />
      ) : (
        <>
          <Section>
            {summary.isSubscribed ? (
              <View className="flex-row flex-wrap items-center justify-between gap-2.5 px-4 py-3">
                <View className="min-w-0 flex-1 flex-row items-center gap-2.5">
                  <View className="size-10 shrink-0 overflow-hidden rounded-xl border border-border bg-secondary">
                    <Image
                      accessibilityIgnoresInvertColors
                      className="size-full"
                      source={getAppLogo()}
                    />
                  </View>
                  <View className="min-w-0 flex-1 gap-0.5">
                    {summary.activePlan ? (
                      <Text className="text-base font-semibold text-foreground" numberOfLines={1}>
                        {summary.activePlan.display_name}
                      </Text>
                    ) : null}
                    <View className="flex-row items-center gap-1.5">
                      <View className="size-2 shrink-0 rounded-full bg-success" />
                      <Text className="shrink text-xs text-muted-foreground" numberOfLines={1}>
                        {expiryDate
                          ? t('cloud.sheet.activeUntil', { date: expiryDate })
                          : t('cloud.sheet.activeStatus')}
                      </Text>
                    </View>
                  </View>
                </View>
                <Button
                  onPress={() => openSubscriptionSheet({ source: 'usage' })}
                  shape="pill"
                  size="sm"
                  testID="cloud-usage-manage-subscription"
                  variant="tonal"
                >
                  {t('cloud.sheet.manageSubscription')}
                </Button>
              </View>
            ) : null}
            {summary.activeQuotaWindows.map((entry) => (
              <CloudQuotaBlock
                entry={entry}
                key={`${entry.allocationId}:${entry.window.window_type}:${entry.window.duration_seconds}:${entry.window.period_start ?? ''}`}
              />
            ))}
            {summary.activeQuotaWindows.length === 0 ? (
              <Section.Item label={t('cloud.usage.noActiveQuota')} showChevron={false} />
            ) : null}
            {!summary.isSubscribed && canShowUpgrade ? (
              <Section.Item
                label={t('cloud.usage.upgradeToPlan', { plan: targetPlanName })}
                onPress={() => openSubscriptionSheet({ source: 'usage' })}
                testID="cloud-usage-manage-subscription"
              />
            ) : null}
          </Section>

          {displayModels.length > 0 ? (
            <Section
              contentClassName="overflow-hidden rounded-2xl bg-card py-1"
              title={t('cloud.usage.includedModels')}
              variant="plain"
            >
              {displayModels.map((model) => {
                const isLocked = !summary.isSubscribed && !model.is_free;
                const canPromptUpgrade = isLocked && canShowUpgrade;
                const label = isLocked
                  ? canPromptUpgrade
                    ? t('cloud.subscription')
                    : undefined
                  : t('cloud.usage.sharedQuota');
                return (
                  <ProviderModelRow
                    disabled={isLocked && !canPromptUpgrade}
                    endMark={{
                      label,
                      content: isLocked ? (
                        <CloudModelLock label={label} />
                      ) : (
                        <Text className="shrink-0 text-xs text-muted-foreground">{label}</Text>
                      ),
                    }}
                    isCloudFree={model.is_free}
                    key={model.id}
                    model={toCloudModelPreview(model)}
                    onPress={
                      canPromptUpgrade
                        ? () =>
                            openSubscriptionSheet({
                              source: 'usage',
                              modelId: model.id,
                              modelName: model.display_name,
                            })
                        : undefined
                    }
                    provider={undefined}
                    variant="management"
                  />
                );
              })}
            </Section>
          ) : null}
        </>
      )}
    </SettingsScrollPage>
  );
}

function CloudQuotaBlock({ entry }: { entry: CloudQuotaWindowEntry }) {
  const { t, i18n } = useTranslation();
  const title = formatQuotaWindow(entry.window, i18n.language, t);
  const resetLabel = formatQuotaResetLabel(entry.window, i18n.language, t);
  const percent = Math.round(entry.ratio * 100);
  const remainingLabel = t('cloud.remainingPercent', {
    percent: formatQuotaPercent(entry.ratio, i18n.language),
  });

  return (
    <View className="gap-2.5 px-4 py-3.5">
      <View className="flex-row items-center justify-between gap-3">
        <Text className="flex-1 text-base font-medium text-foreground">{title}</Text>
        {resetLabel ? (
          <Text className="max-w-1/2 text-right text-xs text-muted-foreground tabular-nums">
            {resetLabel}
          </Text>
        ) : null}
      </View>
      <View className="h-1.5 w-full overflow-hidden rounded-full bg-secondary">
        <View className="h-full rounded-full bg-foreground" style={{ width: `${percent}%` }} />
      </View>
      <Text className="text-sm text-muted-foreground tabular-nums">{remainingLabel}</Text>
    </View>
  );
}
