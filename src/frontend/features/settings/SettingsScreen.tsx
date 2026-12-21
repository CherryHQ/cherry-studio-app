import ActivityIcon from '@cherrystudio/app-icons/icons/activity';
import BellIcon from '@cherrystudio/app-icons/icons/bell';
import Building2Icon from '@cherrystudio/app-icons/icons/building-2';
import CloudIcon from '@cherrystudio/app-icons/icons/cloud';
import DatabaseIcon from '@cherrystudio/app-icons/icons/database';
import InfoIcon from '@cherrystudio/app-icons/icons/info';
import LockIcon from '@cherrystudio/app-icons/icons/lock';
import MicIcon from '@cherrystudio/app-icons/icons/mic';
import PackageIcon from '@cherrystudio/app-icons/icons/package';
import ServerIcon from '@cherrystudio/app-icons/icons/server';
import Settings2Icon from '@cherrystudio/app-icons/icons/settings-2';
import ShieldIcon from '@cherrystudio/app-icons/icons/shield';
import SparklesIcon from '@cherrystudio/app-icons/icons/sparkles';
import Trash2Icon from '@cherrystudio/app-icons/icons/trash-2';
import { Button, Section, Typography, Glyph, AvatarTrigger } from '@cherrystudio/ui/components';
import { ContentStack, Inline, avatarMetrics } from '@cherrystudio/ui/layout';
import { useRouter } from 'expo-router';
import { useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Platform } from 'react-native';

import { accountSignInHref, organizationLabel, useAccount } from '@/frontend/appShell/account';
import {
  canShowCloudUpgradeEntries,
  CloudAvatarRing,
  formatQuotaPercent,
  openSubscriptionSheet,
  selectCloudSubscriptionSummary,
} from '@/frontend/appShell/cloud';
import { ProfileAvatarImage } from '@/frontend/components/Avatar';
import { CapabilityLabel } from '@/frontend/components/Policy';
import { usePreference } from '@/frontend/data/hooks';
import { useCloud } from '@/frontend/hooks/useCloud';

import { SettingsScrollPage } from './components/SettingsScrollPage';
import { useProviderListNavigation } from './provider';

export default function SettingsScreen() {
  const { t, i18n } = useTranslation();
  const router = useRouter();
  const [userName] = usePreference('app.user.name');
  const { state: account } = useAccount();
  const { state: cloudState } = useCloud();
  const summary = selectCloudSubscriptionSummary(cloudState, {
    isEnterprise: account.isEnterprise,
    includeModels: false,
  });
  const canShowUpgrade = canShowCloudUpgradeEntries({
    platform: Platform.OS,
    distributionChannel: cloudState.distributionChannel,
    billingState: cloudState.billing,
  });
  const organization = organizationLabel(account);
  const DetailIcon =
    organization?.kind === 'organization'
      ? Building2Icon
      : organization?.kind === 'server'
        ? ServerIcon
        : null;
  const displayName = userName.trim() || t('settings.profile.setPrompt');
  const profileLabel = (
    <Typography.Body emphasis="strong" numberOfLines={1}>
      {displayName}
    </Typography.Body>
  );
  const avatar = (
    <ProfileAvatarImage accessibilityLabel={displayName} size={avatarMetrics.account.image} />
  );
  const accountDetail = organization ? (
    <Inline gap="snug" size="contained">
      {DetailIcon ? <Glyph icon={DetailIcon} size="caption" tone="muted" /> : null}
      <Typography.Description fit="shrink" numberOfLines={1}>
        {organization.label}
      </Typography.Description>
    </Inline>
  ) : account.isSignedIn ? (
    account.name || account.maskedIdentifier || t('account.signedIn')
  ) : account.isEnterprise ? (
    t('account.enterprise')
  ) : (
    t('account.notSignedIn')
  );
  const { openProviderList, prepareProviderList } = useProviderListNavigation();

  const openProfileSettings = useCallback(() => {
    router.push('/settings/profile');
  }, [router]);
  const { isSubscribed } = summary;
  const planName = summary.activePlan?.display_name;
  const quotaRatio = summary.primaryQuotaWindow?.ratio;
  const subscriptionTrailing = useMemo(() => {
    if (!isSubscribed) return t('cloud.upgrade');
    const planLabel = planName?.trim() || t('cloud.subscribed');
    if (quotaRatio === undefined) return planLabel;
    const remaining = t('cloud.remainingPercent', {
      percent: formatQuotaPercent(quotaRatio, i18n.language),
    });
    return `${planLabel} · ${remaining}`;
  }, [isSubscribed, planName, quotaRatio, i18n.language, t]);

  return (
    <ContentStack size="fill">
      <SettingsScrollPage layout="overview" headerProps={{}}>
        <Section>
          {!account.isSignedIn && !account.isEnterprise ? (
            <AvatarTrigger.Row
              hint={t('settings.profile.edit')}
              avatar={avatar}
              label={profileLabel}
              description={accountDetail}
              onPress={openProfileSettings}
              action={
                <Button
                  onPress={() => router.push(accountSignInHref('/settings'))}
                  size="sm"
                  variant="secondary"
                >
                  {t('account.login.signIn')}
                </Button>
              }
            />
          ) : (
            <Section.Item
              accessibilityHint={t('settings.profile.edit')}
              description={accountDetail}
              label={profileLabel}
              leading={
                !account.isEnterprise && summary.isSubscribed ? (
                  <CloudAvatarRing
                    active={false}
                    ratio={summary.primaryQuotaWindow?.ratio}
                    size={avatarMetrics.account.ring}
                  >
                    {avatar}
                  </CloudAvatarRing>
                ) : (
                  avatar
                )
              }
              onPress={openProfileSettings}
              showChevron
            />
          )}
          {!account.isEnterprise && (summary.isSubscribed || canShowUpgrade) ? (
            <Section.Item
              label={t('cloud.subscription')}
              leading={<Glyph icon={SparklesIcon} />}
              onPress={() =>
                account.isSignedIn && summary.isSubscribed
                  ? router.push('/settings/usage')
                  : openSubscriptionSheet({ source: 'settings' })
              }
              showChevron
              testID="settings-cloud-subscription"
              trailing={
                <Typography.Description format="numeric">
                  {subscriptionTrailing}
                </Typography.Description>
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
            leading={<Glyph icon={CloudIcon} />}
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
            leading={<Glyph icon={PackageIcon} />}
            onPress={() => router.push('/settings/model')}
          />
          <Section.Item
            label={t('aiUsage.title')}
            leading={<Glyph icon={ActivityIcon} />}
            onPress={() => router.push('/home/ai-usage')}
            testID="settings-ai-usage"
          />
        </Section>
        <Section>
          <Section.Item
            label={t('settings.general.title')}
            leading={<Glyph icon={Settings2Icon} />}
            onPress={() => router.push('/settings/appearance')}
            testID="settings-general"
          />
          <Section.Item
            label={t('settings.voice.title')}
            leading={<Glyph icon={MicIcon} />}
            onPress={() => router.push('/settings/voice')}
            testID="settings-voice"
          />
          {Platform.OS === 'ios' || Platform.OS === 'android' ? (
            <Section.Item
              label={t('settings.items.notifications')}
              leading={<Glyph icon={BellIcon} />}
              onPress={() => router.push('/settings/notifications')}
            />
          ) : null}
          <Section.Item
            label={t('settings.items.permissions')}
            leading={<Glyph icon={LockIcon} />}
            onPress={() => router.push('/settings/permissions')}
          />
        </Section>
        <Section footer={t('backup.warning.localOnly')}>
          <Section.Item
            label={t('settings.data.title')}
            description={t('settings.data.localOnlySummary')}
            leading={<Glyph icon={DatabaseIcon} />}
            onPress={() => router.push('/settings/data')}
            testID="settings-data"
          />
          <Section.Item
            label={t('trash.settingsTitle')}
            leading={<Glyph icon={Trash2Icon} />}
            onPress={() => router.push('/settings/trash')}
            testID="settings-trash"
          />
          <Section.Item
            label={t('settings.privacy.title')}
            leading={<Glyph icon={ShieldIcon} />}
            onPress={() => router.push('/settings/privacy')}
          />
          <Section.Item
            label={t('settings.items.aboutUs')}
            leading={<Glyph icon={InfoIcon} />}
            onPress={() => router.push('/settings/about')}
          />
        </Section>
      </SettingsScrollPage>
    </ContentStack>
  );
}
