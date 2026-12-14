import ExternalLinkIcon from '@cherrystudio/app-icons/icons/external-link';
import RefreshCwIcon from '@cherrystudio/app-icons/icons/refresh-cw';
import { Button, ContentState, Image, Section, Typography } from '@cherrystudio/ui/components';
import { Inline } from '@cherrystudio/ui/layout';
import { Redirect, router, useFocusEffect } from 'expo-router';
import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { AppState, Platform, View } from 'react-native';

import { getAppLogo } from '@/frontend/appShell/branding';
import {
  canShowCloudUpgradeEntries,
  formatQuotaPercent,
  openSubscriptionSheet,
  selectCloudSubscriptionSummary,
  toCloudModelPreview,
  useCloudModelBrowser,
  useReturnedCloudModel,
} from '@/frontend/appShell/cloud';
import { CloudModelLock, getCloudModelLockLabelKey } from '@/frontend/components/CloudModelLock';
import { useCloud } from '@/frontend/hooks/useCloud';
import { CLOUD_PROVIDER_ID, CLOUD_PROVIDER_NAME } from '@/shared/contracts/cloud';
import { isEnterpriseProfile } from '@/shared/data/activeProfile';

import { SettingsScrollPage } from '../../../components/SettingsScrollPage';
import { ProviderModelRow } from '../../models/components/ProviderModelRow';

/** Browses the published CherryAI catalog and shows access for the current account. */
export function CloudProviderDetail() {
  const { t, i18n } = useTranslation();
  const path = `/settings/provider/${CLOUD_PROVIDER_ID}`;
  const isEnterprise = isEnterpriseProfile();
  const {
    accountState: account,
    state,
    offers,
    press,
    refresh,
    signInAgain,
  } = useCloudModelBrowser(!isEnterprise, undefined, {
    autoRefresh: false,
    source: 'provider_detail',
  });
  const { cloud } = useCloud({ enabled: false });
  useFocusEffect(
    useCallback(() => {
      if (isEnterprise || account.isEnterprise || account.isRestoringSession) return;
      const refreshIfStale = () => {
        void cloud.refresh('if-stale').catch(() => {});
        void cloud.refreshBillingMethods?.('if-stale').catch(() => {});
        const amdPhase = cloud.getState().amd?.phase;
        if (!amdPhase || amdPhase === 'error' || amdPhase === 'unsupported') {
          void cloud.refreshAmd().catch(() => {});
        }
      };
      refreshIfStale();
      const subscription = AppState.addEventListener('change', (appState) => {
        if (appState === 'active') refreshIfStale();
      });
      return () => subscription.remove();
    }, [account.isEnterprise, account.isRestoringSession, cloud, isEnterprise]),
  );
  useReturnedCloudModel({
    enabled: true,
    pathname: path,
    destination: path,
    state,
    account,
    resume: (id) => () => press(id, path),
  });
  const summary = selectCloudSubscriptionSummary(state, {
    isEnterprise: account.isEnterprise || isEnterprise,
    includeModels: false,
  });
  const canShowUpgrade = canShowCloudUpgradeEntries({
    platform: Platform.OS,
    distributionChannel: state.distributionChannel,
    billingState: state.billing,
  });
  if (!summary.isEligible) return <Redirect href="/settings/provider" />;
  const primaryQuota = summary.primaryQuotaWindow;
  const failed = state.phase === 'error' || state.guestCatalog === 'error';
  const isLoading =
    account.isRestoringSession ||
    (offers.size === 0 &&
      (state.phase === 'loading' ||
        (state.phase === 'signed_out' && state.guestCatalog !== 'ready')));

  return (
    <SettingsScrollPage
      contentClassName="gap-6"
      headerProps={{
        title: CLOUD_PROVIDER_NAME,
        rightActions: [
          {
            accessibilityLabel: t('settings.provider.models.syncTitle'),
            disabled: isLoading || state.isRefreshing,
            icon: RefreshCwIcon,
            key: 'refresh-plan-models',
            nativeIcon: require('@/assets/header-toolbar/refresh-cw.png'),
            onPress: refresh,
            type: 'icon',
          },
        ],
      }}
    >
      {failed && offers.size === 0 ? (
        <ContentState.Error
          title={t(
            state.accountIssue === 'account_disabled'
              ? 'cloud.accountDisabled'
              : state.accountIssue === 'reauth_required'
                ? 'cloud.sessionExpired'
                : 'settings.provider.models.management.loadFailed',
          )}
          primaryAction={{
            children: t(
              state.accountIssue === 'reauth_required' ? 'account.login.reSignIn' : 'common.retry',
            ),
            disabled: state.isRefreshing,
            onPress: state.accountIssue === 'reauth_required' ? () => signInAgain(path) : refresh,
          }}
        />
      ) : isLoading ? (
        <ContentState.Loading title={t('settings.provider.models.loading')} />
      ) : offers.size === 0 ? (
        <ContentState.Empty title={t('settings.provider.models.empty')} />
      ) : (
        <>
          {summary.isSubscribed ? (
            <Section>
              <View className="gap-2.5 px-4 py-3.5">
                <Inline gap="control" justify="between">
                  <View className="min-w-0 shrink flex-row items-center gap-2">
                    <Image
                      accessibilityIgnoresInvertColors
                      className="size-4.5 rounded"
                      source={getAppLogo()}
                    />
                    <Typography.Body emphasis="strong" fit="shrink">
                      {summary.activePlan?.display_name?.trim() || t('cloud.title')}
                    </Typography.Body>
                  </View>
                  {primaryQuota ? (
                    <Typography.Caption fit="fixed" format="numeric">
                      {t('cloud.remainingPercent', {
                        percent: formatQuotaPercent(primaryQuota.ratio, i18n.language),
                      })}
                    </Typography.Caption>
                  ) : null}
                </Inline>
                {primaryQuota ? (
                  <View className="h-1.5 w-full overflow-hidden rounded-full bg-secondary">
                    <View
                      className="h-full rounded-full bg-foreground"
                      style={{ width: `${Math.round(primaryQuota.ratio * 100)}%` }}
                    />
                  </View>
                ) : null}
              </View>
              <Section.Item
                label={t('cloud.provider.viewUsageAndReset')}
                onPress={() => router.push('/settings/usage')}
                testID="cloud-provider-view-usage"
              />
            </Section>
          ) : canShowUpgrade ? (
            <Section>
              <Section.Item
                label={summary.featuredAvailablePlan?.display_name?.trim() || t('cloud.title')}
                leading={
                  <View className="size-9 items-center justify-center overflow-hidden rounded-xl border border-border bg-secondary">
                    <Image
                      accessibilityIgnoresInvertColors
                      className="size-9"
                      source={getAppLogo()}
                    />
                  </View>
                }
                showChevron={false}
                trailing={
                  <Button
                    onPress={() => openSubscriptionSheet({ source: 'provider_detail' })}
                    shape="pill"
                    size="xs"
                    testID="cloud-provider-upgrade"
                    variant="default"
                  >
                    {t('cloud.upgrade')}
                  </Button>
                }
              />
            </Section>
          ) : null}
          <Section
            contentClassName="overflow-hidden rounded-2xl bg-card py-1"
            title={t('settings.provider.models.listTitle')}
            variant="plain"
          >
            {Array.from(offers.values(), (offer) => {
              const hideSubscriptionLock =
                !canShowUpgrade && offer.reason === 'subscription_required';
              const lockLabelKey = hideSubscriptionLock
                ? undefined
                : getCloudModelLockLabelKey(offer);
              const lockLabel = lockLabelKey ? t(lockLabelKey) : undefined;
              return (
                <ProviderModelRow
                  accessibilityHint={offer.canViewUsage ? t('cloud.amd.viewUsage') : undefined}
                  endMark={{
                    label: lockLabel,
                    content: offer.reason ? (
                      <CloudModelLock label={lockLabel} />
                    ) : (
                      <View
                        className="w-5 items-center"
                        importantForAccessibility="no-hide-descendants"
                      >
                        {offer.canViewUsage ? (
                          <ExternalLinkIcon className="size-3.5 text-muted-foreground" />
                        ) : null}
                      </View>
                    ),
                  }}
                  disabled={
                    offer.reason === 'unavailable' ||
                    offer.reason === 'not_entitled' ||
                    hideSubscriptionLock
                  }
                  isCloudFree={offer.model.is_free}
                  key={offer.model.id}
                  model={toCloudModelPreview(offer.model)}
                  onPress={
                    !hideSubscriptionLock && (offer.reason || offer.canViewUsage)
                      ? () => press(offer.model.id, path)
                      : undefined
                  }
                  provider={undefined}
                  variant="management"
                />
              );
            })}
          </Section>
        </>
      )}
    </SettingsScrollPage>
  );
}
