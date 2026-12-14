import { Typography, FirstUse } from '@cherrystudio/ui/components';
import { ContentStack } from '@cherrystudio/ui/layout';
import { useTranslation } from 'react-i18next';
import { Platform } from 'react-native';

import { useBackendModule, usePreference } from '@/frontend/data';
import { useNotificationSystemSettings } from '@/frontend/data/hooks';
import { isNotificationBlocked } from '@/shared/notifications/notificationPermission';

import { OnboardingPage } from '../components/OnboardingPage';
import { useNotificationOnboardingActions } from './useNotificationOnboardingActions';
import type { OnboardingProgress } from './useOnboardingProgress';

export function NotificationsOnboardingStep({ progress }: { progress: OnboardingProgress }) {
  const { t } = useTranslation();
  const execution = useBackendModule('backgroundExecution');
  const permissions = useBackendModule('permissions');
  const [notifications, setNotifications] = usePreference('chat.completion_notifications.enabled');
  const {
    settings: { data: settings },
    permission,
    recordPermission,
  } = useNotificationSystemSettings();
  const {
    act,
    continue: next,
    skip,
    isActing,
  } = useNotificationOnboardingActions({
    progress,
    notifications,
    setPermission: recordPermission,
  });
  const busy = progress.isSaving || isActing;

  const blocked = permission && isNotificationBlocked(permission);

  return (
    <OnboardingPage
      description={t('onboarding.notifications.description')}
      footer={
        <>
          <FirstUse.Button
            loading={busy}
            onPress={() => void next()}
            testID="onboarding-notifications-continue"
          >
            {t('onboarding.continue')}
          </FirstUse.Button>
          <FirstUse.Button
            disabled={progress.isSaving}
            onPress={() => void skip()}
            testID="onboarding-notifications-skip"
            variant="text"
          >
            {t('onboarding.skip')}
          </FirstUse.Button>
        </>
      }
      onBack={busy ? undefined : () => void progress.advance('permissions')}
      step={{ current: 3, total: 4, label: t('onboarding.preparation.step', { current: 3 }) }}
      testID="onboarding-notifications"
      title={t('onboarding.notifications.title')}
    >
      <FirstUse.Choice
        checked={notifications}
        description={t('settings.notifications.completion.description')}
        disabled={busy}
        onPress={() => void act(() => setNotifications(!notifications, { optimistic: false }))}
        title={t('settings.notifications.completion.title')}
        testID="onboarding-notifications-enabled"
      />
      {progress.saveFailed ? (
        <Typography.Compact tone="destructive">{t('onboarding.saveFailed')}</Typography.Compact>
      ) : null}
      {blocked ? (
        <ContentStack align="start" gap="compact">
          <Typography.Description>
            {t('settings.notifications.completion.permissionDenied')}
          </Typography.Description>
          <FirstUse.Button
            disabled={busy}
            onPress={() => void act(() => permissions.openSystemSettings())}
            variant="text"
          >
            {t('settings.notifications.completion.systemSettings')}
          </FirstUse.Button>
        </ContentStack>
      ) : null}
      <ContentStack gap="group">
        <Typography.Body emphasis="medium">{t('backgroundRun.title')}</Typography.Body>
        <Typography.Description>
          {t(Platform.OS === 'ios' ? 'backgroundRun.ios.guide' : 'backgroundRun.android.guide')}
        </Typography.Description>
        {settings?.lowPowerMode ? (
          <Typography.Description>
            {t('backgroundRun.ios.power')}: {t('backgroundRun.enabled')}
          </Typography.Description>
        ) : null}
        <FirstUse.Button
          disabled={busy}
          onPress={() => void act(() => execution.openSettings())}
          variant="secondary"
        >
          {t('backgroundRun.settings')}
        </FirstUse.Button>
      </ContentStack>
    </OnboardingPage>
  );
}
