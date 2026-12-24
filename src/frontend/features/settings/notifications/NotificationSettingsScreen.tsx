import { Section, useToast } from '@cherrystudio/ui/components';
import Constants from 'expo-constants';
import { ActivityAction, startActivityAsync } from 'expo-intent-launcher';
import { openSettings } from 'expo-linking';
import { useTranslation } from 'react-i18next';
import { Platform } from 'react-native';

import { useBackendModule } from '@/frontend/data';
import {
  useBackgroundExecutionStatus,
  useNotificationSystemSettings,
  usePreference,
} from '@/frontend/data/hooks';
import { useDeviceAccess } from '@/frontend/hooks/devicePermission/useDeviceAccess';
import { useActionFeedback } from '@/frontend/hooks/useActionFeedback';
import { isNotificationBlocked } from '@/shared/notifications/notificationPermission';

import { SettingsScrollPage } from '../components/SettingsScrollPage';

const STATUS_KEYS = {
  active: 'backgroundRun.status.active',
  idle: 'backgroundRun.status.idle',
  interrupted: 'backgroundRun.status.interrupted',
  limited: 'backgroundRun.status.limited',
  starting: 'backgroundRun.status.starting',
} as const;

export default function NotificationSettingsScreen() {
  const { t } = useTranslation();
  const { toast } = useToast();
  const execution = useBackendModule('backgroundExecution');
  const permissions = useDeviceAccess();
  const feedback = useActionFeedback();
  const status = useBackgroundExecutionStatus();
  const {
    settings: systemSettings,
    permission,
    recordPermission,
  } = useNotificationSystemSettings();
  const settings = systemSettings.isError ? null : systemSettings.data;
  const [isLiveActivityEnabled, setIsLiveActivityEnabled] = usePreference(
    'chat.background_reply.enabled',
  );
  const [isCompletionNotificationEnabled, setIsCompletionNotificationEnabled] = usePreference(
    'chat.completion_notifications.enabled',
  );
  const isNotificationPermissionBlocked = permission ? isNotificationBlocked(permission) : false;
  const supportsContinuedProcessing =
    Platform.OS === 'ios' && Number.parseInt(String(Platform.Version), 10) >= 26;

  const reportSettingsFailure = () => {
    toast.show({ label: t('settings.notifications.completion.settingsFailed'), variant: 'danger' });
  };
  const openBackgroundSettings = () => {
    void execution.openSettings().catch(reportSettingsFailure);
  };
  const openSystemSettings = () => {
    void openSettings().catch(reportSettingsFailure);
  };
  const setLiveActivityPreference = (isEnabled: boolean) => {
    void setIsLiveActivityEnabled(isEnabled).catch(() => {
      toast.show({ label: t('settings.notifications.liveActivity.saveFailed'), variant: 'danger' });
    });
  };
  const setCompletionNotificationPreference = (isEnabled: boolean) => {
    void setIsCompletionNotificationEnabled(isEnabled).then(
      () => {
        if (!isEnabled) return;
        // The preference is already saved; a request failure is not a save failure.
        void feedback(permissions.requestNotifications, {
          failure: t('settings.notifications.completion.permissionFailed'),
        }).then((result) => {
          if (result.status !== 'completed') return;
          recordPermission(result.value);
          if (isNotificationBlocked(result.value))
            toast.show({
              label: t('settings.notifications.completion.permissionDenied'),
              variant: 'warning',
            });
        });
      },
      () => {
        toast.show({ label: t('settings.notifications.completion.saveFailed'), variant: 'danger' });
      },
    );
  };
  const openNotificationSettings = () => {
    void startActivityAsync(ActivityAction.APP_NOTIFICATION_SETTINGS, {
      extra: { 'android.provider.extra.APP_PACKAGE': Constants.expoConfig?.android?.package },
    }).catch(reportSettingsFailure);
  };

  return (
    <SettingsScrollPage gap="section" headerProps={{ title: t('settings.notifications.title') }}>
      <Section title={t('backgroundRun.title')} footer={t('backgroundRun.description')}>
        <Section.Item label={t('backgroundRun.status')} description={t(STATUS_KEYS[status])} />
        <Section.Item
          label={t(Platform.OS === 'ios' ? 'backgroundRun.ios.power' : 'backgroundRun.power')}
          description={t(
            settings
              ? settings.lowPowerMode
                ? 'backgroundRun.enabled'
                : 'backgroundRun.disabled'
              : 'backgroundRun.unknown',
          )}
        />
      </Section>
      {Platform.OS === 'android' ? (
        <Section footer={t('backgroundRun.android.guide')}>
          <Section.Item
            label={t('backgroundRun.android.battery')}
            description={t(
              settings?.batteryOptimizationExempt === true
                ? 'backgroundRun.android.unrestricted'
                : settings?.batteryOptimizationExempt === false
                  ? 'backgroundRun.android.restricted'
                  : 'backgroundRun.unknown',
            )}
            onPress={openBackgroundSettings}
          />
          <Section.Item
            label={t('backgroundRun.android.vendor')}
            description={t('backgroundRun.android.vendorHint')}
            onPress={openSystemSettings}
          />
        </Section>
      ) : (
        <>
          <Section footer={t('backgroundRun.ios.guide')}>
            <Section.Item
              label={t('backgroundRun.settings')}
              description={t('backgroundRun.ios.limited')}
              onPress={openBackgroundSettings}
            />
          </Section>
          {supportsContinuedProcessing ? <ContinuedProcessingSetting /> : null}
          <Section
            footer={t(
              supportsContinuedProcessing
                ? 'settings.notifications.liveActivity.descriptionWithContinuedProcessing'
                : 'settings.notifications.liveActivity.description',
            )}
          >
            <Section.SwitchItem
              label={t('settings.notifications.liveActivity.title')}
              onValueChange={setLiveActivityPreference}
              value={isLiveActivityEnabled}
            />
            {isLiveActivityEnabled && settings?.liveActivitiesEnabled === false ? (
              <Section.Item
                label={t('settings.notifications.completion.systemSettings')}
                onPress={openSystemSettings}
              />
            ) : null}
          </Section>
        </>
      )}
      <Section
        footer={t(
          isNotificationPermissionBlocked
            ? 'settings.notifications.completion.permissionDenied'
            : 'settings.notifications.completion.description',
        )}
      >
        <Section.SwitchItem
          label={t('settings.notifications.completion.title')}
          onValueChange={setCompletionNotificationPreference}
          value={isCompletionNotificationEnabled}
        />
        {Platform.OS === 'ios' && isNotificationPermissionBlocked ? (
          <Section.Item
            label={t('settings.notifications.completion.systemSettings')}
            onPress={openSystemSettings}
          />
        ) : null}
      </Section>
      {Platform.OS === 'android' ? (
        <Section footer={t('notifications.android.systemDescription')}>
          <Section.Item
            label={t('notifications.android.systemSettings')}
            onPress={openNotificationSettings}
          />
        </Section>
      ) : null}
    </SettingsScrollPage>
  );
}

function ContinuedProcessingSetting() {
  const { t } = useTranslation();
  const { toast } = useToast();
  const [enabled, setEnabled] = usePreference('app.ios_continued_processing.enabled');
  const label = t('settings.notifications.continuedProcessing.title');
  const description = t('settings.notifications.continuedProcessing.description');

  return (
    <Section footer={description}>
      <Section.SwitchItem
        accessibilityLabel={label}
        accessibilityHint={description}
        label={label}
        onValueChange={(value) => {
          void setEnabled(value, { optimistic: false }).catch(() => {
            toast.show({ label: t('backgroundRun.ios.saveFailed'), variant: 'danger' });
          });
        }}
        value={enabled}
      />
    </Section>
  );
}
