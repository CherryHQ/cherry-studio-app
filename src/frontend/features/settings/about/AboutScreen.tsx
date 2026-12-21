import GithubIcon from '@cherrystudio/app-icons/icons/github';
import GlobeIcon from '@cherrystudio/app-icons/icons/globe';
import HistoryIcon from '@cherrystudio/app-icons/icons/history';
import MailIcon from '@cherrystudio/app-icons/icons/mail';
import MessageSquareTextIcon from '@cherrystudio/app-icons/icons/message-square-text';
import RefreshCwIcon from '@cherrystudio/app-icons/icons/refresh-cw';
import SparklesIcon from '@cherrystudio/app-icons/icons/sparkles';
import {
  Badge,
  Section,
  useToast,
  Typography,
  Glyph,
  BrandAvatar,
} from '@cherrystudio/ui/components';
import { ContentStack } from '@cherrystudio/ui/layout';
import * as Application from 'expo-application';
import Constants from 'expo-constants';
import * as Device from 'expo-device';
import { useRouter } from 'expo-router';
import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { Linking, Platform } from 'react-native';

import { useAppUpdateEntry } from '@/frontend/appShell/appUpdate';
import { getAppLogo } from '@/frontend/appShell/branding';
import { useFeatureGuideController } from '@/frontend/appShell/featureGuide';
import { openExternalUrl } from '@/frontend/utils/openExternalUrl';

import { SettingsScrollPage } from '../components/SettingsScrollPage';

const APP_VERSION = Application.nativeApplicationVersion?.trim();
const APP_BUILD = Application.nativeBuildVersion;
const APP_PROFILE = Constants.expoConfig?.extra?.sentryEnvironment;
const SUPPORT_EMAIL = 'support@cherry-ai.com';
const ABOUT_LINKS = {
  repository: 'https://github.com/CherryHQ/cherry-studio-app',
  website: 'https://www.cherry-ai.com/',
} as const;

export default function AboutSettingsScreen() {
  const { t } = useTranslation();
  const router = useRouter();
  const { toast } = useToast();
  const { replayCoreTour } = useFeatureGuideController();
  const { checkForUpdates, hasAvailableUpdate, isEnabled, isFetching } = useAppUpdateEntry();
  const versionLabel = APP_VERSION ? `v${APP_VERSION}` : t('settings.about.version.unknown');
  const buildLabel = APP_BUILD ? t('settings.about.version.build', { build: APP_BUILD }) : null;
  const environmentLabel =
    __DEV__ || APP_PROFILE === 'development'
      ? t('settings.about.version.development')
      : APP_PROFILE === 'preview'
        ? t('settings.about.version.preview')
        : null;
  const versionDetails = [versionLabel, environmentLabel, buildLabel].filter(Boolean).join(' · ');
  const systemDetails = [Device.osName ?? Platform.OS, Device.osVersion].filter(Boolean).join(' ');

  const openLink = useCallback((url: string) => {
    void openExternalUrl(url);
  }, []);

  const openEmail = () => {
    const subject = encodeURIComponent(t('settings.about.contact.subject'));
    const body = encodeURIComponent(
      t('settings.about.contact.body', { system: systemDetails, version: versionDetails }),
    );
    void Linking.openURL(`mailto:${SUPPORT_EMAIL}?subject=${subject}&body=${body}`).catch(() => {
      toast.show({
        label: t('settings.about.contact.failed', { email: SUPPORT_EMAIL }),
        variant: 'danger',
      });
    });
  };

  return (
    <>
      <SettingsScrollPage
        gap="group"
        headerProps={{
          rightActions: [
            {
              accessibilityLabel: t('settings.about.repository.title'),
              icon: GithubIcon,
              key: 'repository',
              onPress: () => openLink(ABOUT_LINKS.repository),
              type: 'icon',
            },
          ],
          title: t('settings.about.header'),
        }}
      >
        <BrandAvatar.Signature source={getAppLogo()}>
          <ContentStack align="center" gap="tight">
            <Typography.SubsectionTitle>{t('common.cherryStudio')}</Typography.SubsectionTitle>
            <Typography.Description align="center">{versionDetails}</Typography.Description>
          </ContentStack>
        </BrandAvatar.Signature>

        <Section>
          {isEnabled ? (
            <Section.Item
              accessibilityHint={hasAvailableUpdate ? t('appUpdate.confirmTitle') : undefined}
              accessibilityState={{ busy: isFetching }}
              label={t('appUpdate.check')}
              leading={<Glyph icon={RefreshCwIcon} />}
              onPress={() => void checkForUpdates()}
              showChevron={false}
              testID="settings-check-update"
              trailing={
                hasAvailableUpdate ? (
                  <Badge label={t('appUpdate.newBadge')} testID="settings-update-new" />
                ) : undefined
              }
            />
          ) : null}
          <Section.Item
            accessibilityHint={t('featureGuide.replay.description')}
            label={t('featureGuide.replay.title')}
            leading={<Glyph icon={SparklesIcon} />}
            onPress={() => {
              router.replace('/');
              replayCoreTour();
            }}
            showChevron={false}
            testID="settings-feature-guide-replay"
          />
          <Section.Item
            accessibilityHint={t('settings.about.feedback.description')}
            label={t('settings.about.feedback.title')}
            leading={<Glyph icon={MessageSquareTextIcon} />}
            onPress={() => router.push('/settings/about/feedback/new')}
            showChevron={false}
          />
          <Section.Item
            label={t('settings.about.feedback.history.title')}
            leading={<Glyph icon={HistoryIcon} />}
            onPress={() => router.push('/settings/about/feedback')}
            testID="feedback-history-entry"
          />
          <Section.Item
            label={t('settings.about.contact.title')}
            leading={<Glyph icon={MailIcon} />}
            onPress={openEmail}
          />
          <Section.Item
            accessibilityRole="link"
            label={t('settings.about.website.title')}
            leading={<Glyph icon={GlobeIcon} />}
            onPress={() => openLink(ABOUT_LINKS.website)}
          />
        </Section>
      </SettingsScrollPage>
    </>
  );
}
