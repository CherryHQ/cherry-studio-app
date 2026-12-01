import ActivityIcon from '@cherrystudio/app-icons/icons/activity';
import BellIcon from '@cherrystudio/app-icons/icons/bell';
import CloudIcon from '@cherrystudio/app-icons/icons/cloud';
import DatabaseIcon from '@cherrystudio/app-icons/icons/database';
import InfoIcon from '@cherrystudio/app-icons/icons/info';
import LockIcon from '@cherrystudio/app-icons/icons/lock';
import MicIcon from '@cherrystudio/app-icons/icons/mic';
import NavDevicesIcon from '@cherrystudio/app-icons/icons/nav-devices';
import PackageIcon from '@cherrystudio/app-icons/icons/package';
import Settings2Icon from '@cherrystudio/app-icons/icons/settings-2';
import ShieldIcon from '@cherrystudio/app-icons/icons/shield';
import { Section } from '@cherrystudio/ui/components';
import { useRouter } from 'expo-router';
import { useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Platform, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { accountSignInHref, organizationLabel, useAccount } from '@/frontend/appShell/account';
import { RouteHeader } from '@/frontend/appShell/header';
import { useSpeechPlaybackInset } from '@/frontend/appShell/speechPlayback';
import { CapabilityLabel } from '@/frontend/components/Policy';
import { usePreference } from '@/frontend/data/hooks';

import { ProfileHero } from './components/ProfileHero';
import { useProviderListNavigation } from './provider';

export default function SettingsScreen() {
  const { t } = useTranslation();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [userName] = usePreference('app.user.name');
  const { state: account } = useAccount();
  const organization = organizationLabel(account);
  const accountDetail = organization
    ? { label: organization.label, icon: organization.kind }
    : account.isSignedIn
      ? { label: account.name || account.maskedIdentifier || t('account.signedIn') }
      : account.isEnterprise
        ? { label: t('account.enterprise') }
        : undefined;
  const { openProviderList, prepareProviderList } = useProviderListNavigation();
  const speechInset = useSpeechPlaybackInset();

  const openProfileSettings = useCallback(() => {
    router.push('/settings/profile');
  }, [router]);
  const contentContainerStyle = useMemo(
    () => ({ paddingBottom: insets.bottom, paddingTop: speechInset }),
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
        <ProfileHero
          detail={accountDetail}
          onPress={openProfileSettings}
          onSignIn={
            account.isSignedIn || account.isEnterprise
              ? undefined
              : () => router.push(accountSignInHref('/settings'))
          }
          userName={userName}
        />
        <View className="gap-6 px-4 pt-2">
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
            {Platform.OS === 'android' ? (
              <Section.Item
                label={t('phoneControl.title', 'Phone Control')}
                leading={<NavDevicesIcon className="size-4 text-foreground" />}
                onPress={() => router.push('/settings/phone-control')}
                testID="settings-phone-control"
              />
            ) : null}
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
