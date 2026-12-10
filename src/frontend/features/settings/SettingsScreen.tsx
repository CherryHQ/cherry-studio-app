import ActivityIcon from '@cherrystudio/app-icons/icons/activity';
import BellIcon from '@cherrystudio/app-icons/icons/bell';
import Building2Icon from '@cherrystudio/app-icons/icons/building-2';
import CloudIcon from '@cherrystudio/app-icons/icons/cloud';
import DatabaseIcon from '@cherrystudio/app-icons/icons/database';
import GaugeIcon from '@cherrystudio/app-icons/icons/gauge';
import InfoIcon from '@cherrystudio/app-icons/icons/info';
import LockIcon from '@cherrystudio/app-icons/icons/lock';
import MicIcon from '@cherrystudio/app-icons/icons/mic';
import PackageIcon from '@cherrystudio/app-icons/icons/package';
import ServerIcon from '@cherrystudio/app-icons/icons/server';
import Settings2Icon from '@cherrystudio/app-icons/icons/settings-2';
import ShieldIcon from '@cherrystudio/app-icons/icons/shield';
import SparklesIcon from '@cherrystudio/app-icons/icons/sparkles';
import { Button, Section } from '@cherrystudio/ui/components';
import { useRouter } from 'expo-router';
import { useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Platform, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { accountSignInHref, organizationLabel, useAccount } from '@/frontend/appShell/account';
import {
  CloudAvatarRing,
  formatQuotaPercent,
  openSubscriptionSheet,
  selectCloudSubscriptionSummary,
} from '@/frontend/appShell/cloud';
import { RouteHeader } from '@/frontend/appShell/header';
import { useSpeechPlaybackInset } from '@/frontend/appShell/speechPlayback';
import { ProfileAvatarImage } from '@/frontend/components/Avatar';
import { CapabilityLabel } from '@/frontend/components/Policy';
import { usePreference } from '@/frontend/data/hooks';
import { useCloud } from '@/frontend/hooks/useCloud';

import { useProviderListNavigation } from './provider';

const SETTINGS_BOTTOM_PADDING = 24;

export default function SettingsScreen() {
  const { t, i18n } = useTranslation();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [userName] = usePreference('app.user.name');
  const { state: account } = useAccount();
  const { state: cloudState } = useCloud();
  const summary = selectCloudSubscriptionSummary(cloudState, {
    isEnterprise: account.isEnterprise,
  });
  const organization = organizationLabel(account);
  const DetailIcon =
    organization?.kind === 'organization'
      ? Building2Icon
      : organization?.kind === 'server'
        ? ServerIcon
        : null;
  const displayName = userName.trim() || t('settings.profile.setPrompt');
  const avatar = <ProfileAvatarImage accessibilityLabel={displayName} size={40} />;
  const accountDetail = organization ? (
    <View className="max-w-full flex-row items-center gap-1.5">
      {DetailIcon ? <DetailIcon className="size-3.5 text-muted-foreground" /> : null}
      <Text className="shrink text-sm text-muted-foreground" numberOfLines={1}>
        {organization.label}
      </Text>
    </View>
  ) : account.isSignedIn ? (
    account.name || account.maskedIdentifier || t('account.signedIn')
  ) : account.isEnterprise ? (
    t('account.enterprise')
  ) : (
    t('account.notSignedIn')
  );
  const { openProviderList, prepareProviderList } = useProviderListNavigation();
  const speechInset = useSpeechPlaybackInset();

  const openProfileSettings = useCallback(() => {
    router.push('/settings/profile');
  }, [router]);
  const contentContainerStyle = useMemo(
    () => ({ paddingBottom: insets.bottom + SETTINGS_BOTTOM_PADDING, paddingTop: speechInset }),
    [insets.bottom, speechInset],
  );

  return (
    <View className="flex-1">
      <RouteHeader />
      <ScrollView
        alwaysBounceVertical={false}
        contentContainerStyle={contentContainerStyle}
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
      >
        <View className="gap-6 px-4 pt-3">
          <Section>
            <Section.Item
              accessibilityHint={t('settings.profile.edit')}
              description={accountDetail}
              label={
                <Text className="font-semibold text-base text-foreground" numberOfLines={1}>
                  {displayName}
                </Text>
              }
              leading={
                !account.isEnterprise && summary.isSubscribed ? (
                  <CloudAvatarRing
                    active={false}
                    ratio={summary.primaryQuotaWindow?.ratio}
                    size={48}
                  >
                    {avatar}
                  </CloudAvatarRing>
                ) : (
                  avatar
                )
              }
              onPress={openProfileSettings}
              showChevron={account.isSignedIn || account.isEnterprise}
              trailing={
                !account.isSignedIn && !account.isEnterprise ? (
                  <Button
                    onPress={() => router.push(accountSignInHref('/settings'))}
                    size="sm"
                    variant="tonal"
                  >
                    {t('account.login.signIn')}
                  </Button>
                ) : undefined
              }
            />
            {!account.isEnterprise && account.isSignedIn ? (
              <Section.Item
                label={t('cloud.usage.title')}
                leading={<GaugeIcon className="size-4 text-foreground" />}
                onPress={() => router.push('/settings/usage')}
                showChevron
                testID="settings-cloud-usage"
                trailing={
                  summary.primaryQuotaWindow ? (
                    <Text className="text-sm text-muted-foreground tabular-nums">
                      {t('cloud.remainingPercent', {
                        percent: formatQuotaPercent(
                          summary.primaryQuotaWindow.ratio,
                          i18n.language,
                        ),
                      })}
                    </Text>
                  ) : undefined
                }
              />
            ) : null}
            {!account.isEnterprise ? (
              <Section.Item
                label={
                  summary.activePlan?.display_name?.trim() ||
                  summary.featuredAvailablePlan?.display_name?.trim() ||
                  t('cloud.title')
                }
                leading={<SparklesIcon className="size-4 text-foreground" />}
                onPress={() => openSubscriptionSheet({ source: 'settings' })}
                showChevron
                testID="settings-cloud-subscription"
                trailing={
                  <Text className="text-sm text-muted-foreground">
                    {summary.isSubscribed ? t('cloud.subscribed') : t('cloud.upgrade')}
                  </Text>
                }
              />
            ) : null}
          </Section>
          <Section>
            <Section.Item
              accessibilityLabel={t('settings.items.modelService')}
              label={
                <CapabilityLabel
                  capability="providerSettings"
                  label={t('settings.items.modelService')}
                />
              }
              leading={<CloudIcon className="size-4 text-foreground" />}
              onPress={openProviderList}
              onPressIn={prepareProviderList}
            />
            <Section.Item
              accessibilityLabel={t('settings.items.defaultModel')}
              label={
                <CapabilityLabel
                  capability="modelSettings"
                  label={t('settings.items.defaultModel')}
                />
              }
              leading={<PackageIcon className="size-4 text-foreground" />}
              onPress={() => router.push('/settings/model')}
            />
            <Section.Item
              label={t('aiUsage.title')}
              leading={<ActivityIcon className="size-4 text-foreground" />}
              onPress={() => router.push('/home/ai-usage')}
              testID="settings-ai-usage"
            />
          </Section>
          <Section>
            <Section.Item
              label={t('settings.general.title')}
              leading={<Settings2Icon className="size-4 text-foreground" />}
              onPress={() => router.push('/settings/appearance')}
              testID="settings-general"
            />
            <Section.Item
              label={t('settings.voice.title')}
              leading={<MicIcon className="size-4 text-foreground" />}
              onPress={() => router.push('/settings/voice')}
              testID="settings-voice"
            />
            {Platform.OS === 'ios' || Platform.OS === 'android' ? (
              <Section.Item
                label={t('settings.items.notifications')}
                leading={<BellIcon className="size-4 text-foreground" />}
                onPress={() => router.push('/settings/notifications')}
              />
            ) : null}
            <Section.Item
              label={t('settings.items.permissions')}
              leading={<LockIcon className="size-4 text-foreground" />}
              onPress={() => router.push('/settings/permissions')}
            />
          </Section>
          <Section>
            <Section.Item
              label={t('settings.data.title')}
              leading={<DatabaseIcon className="size-4 text-foreground" />}
              onPress={() => router.push('/settings/data')}
              testID="settings-data"
            />
            <Section.Item
              label={t('settings.privacy.title')}
              leading={<ShieldIcon className="size-4 text-foreground" />}
              onPress={() => router.push('/settings/privacy')}
            />
            <Section.Item
              label={t('settings.items.aboutUs')}
              leading={<InfoIcon className="size-4 text-foreground" />}
              onPress={() => router.push('/settings/about')}
            />
          </Section>
        </View>
      </ScrollView>
    </View>
  );
}
