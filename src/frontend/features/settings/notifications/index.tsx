import { Section, useToast } from '@cherrystudio/ui/components';
import Constants from 'expo-constants';
import { ActivityAction, startActivityAsync } from 'expo-intent-launcher';
import { openSettings } from 'expo-linking';
import { useState } from 'react';
import { Platform } from 'react-native';

import { SettingsScrollPage } from '@/frontend/components/SettingsScrollPage';
import { useBackendModule } from '@/frontend/data';
import {
  useBackgroundExecutionStatus,
  useNotificationSystemSettings,
  usePreference,
} from '@/frontend/data/hooks';
import { useDeviceAccess } from '@/frontend/hooks/devicePermission/useDeviceAccess';
import { useActionFeedback } from '@/frontend/hooks/useActionFeedback';
import { useI18n } from '@/frontend/i18n';
import { isNotificationBlocked } from '@/shared/notifications/notificationPermission';

import { PreferenceSwitchItem } from '../components/PreferenceSwitchItem';

const NOTIFICATION_OPTIONS = [
  ['chat.notification_sound.enabled', 'settings.notifications.sound'],
  ['chat.completion_notifications.enabled', 'settings.notifications.completion.title'],
  // A failed write must not withdraw a pending decision from Notification Center.
  [
    'chat.decision_notifications.enabled',
    'settings.notifications.decisions',
    { optimistic: false },
  ],
  ['chat.failure_notifications.enabled', 'settings.notifications.failure'],
] as const;

const STATUS_KEYS = {
  active: 'backgroundRun.status.active',
  disabled: 'backgroundRun.disabled',
  idle: 'backgroundRun.status.idle',
  interrupted: 'backgroundRun.status.interrupted',
  limited: 'backgroundRun.status.limited',
  starting: 'backgroundRun.status.starting',
} as const;

export function NotificationSettingsScreen() {
  const { t } = useI18n();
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
  const [notificationsEnabled, setNotificationsEnabled] = usePreference(
    'chat.notifications.enabled',
  );
  const [savingNotifications, setSavingNotifications] = useState(false);
  const [isLiveActivityEnabled, setLiveActivityEnabled] = usePreference(
    'chat.background_reply.enabled',
  );
  const [audioConsent, setAudioConsent] = usePreference('app.background_audio.consent');
  const isNotificationPermissionBlocked =
    notificationsEnabled && permission && isNotificationBlocked(permission);
  const supportsContinuedProcessing =
    Platform.OS === 'ios' && Number.parseInt(String(Platform.Version), 10) >= 26;

  const liveActivityDescription = supportsContinuedProcessing
    ? t('settings.notifications.liveActivity.description')
    : undefined;

  const reportSettingsFailure = () => {
    toast.show({ label: t('settings.notifications.completion.settingsFailed'), variant: 'danger' });
  };
  const openBackgroundSettings = () => {
    void execution.openSettings().catch(reportSettingsFailure);
  };
  const openSystemSettings = () => {
    void openSettings().catch(reportSettingsFailure);
  };
  const setNotificationPreference = async (enabled: boolean) => {
    setSavingNotifications(true);
    try {
      const saved = await feedback(() => setNotificationsEnabled(enabled, { optimistic: false }), {
        failure: t('settings.notifications.saveFailed'),
      });
      if (!enabled || saved.status !== 'completed') return;
      const result = await feedback(permissions.requestNotifications, {
        failure: t('settings.notifications.completion.permissionFailed'),
      });
      if (result.status !== 'completed') return;
      recordPermission(result.value);
      if (isNotificationBlocked(result.value))
        toast.show({
          label: t('settings.notifications.completion.permissionDenied'),
          variant: 'warning',
        });
    } finally {
      setSavingNotifications(false);
    }
  };
  const openNotificationSettings = () => {
    void startActivityAsync(ActivityAction.APP_NOTIFICATION_SETTINGS, {
      extra: { 'android.provider.extra.APP_PACKAGE': Constants.expoConfig?.android?.package },
    }).catch(reportSettingsFailure);
  };

  return (
    <SettingsScrollPage gap="section" headerProps={{ title: t('settings.notifications.title') }}>
      <Section
        footer={
          isNotificationPermissionBlocked
            ? t('settings.notifications.completion.permissionDenied')
            : undefined
        }
      >
        <Section.SwitchItem
          label={t('settings.notifications.enabled')}
          disabled={savingNotifications}
          onValueChange={(enabled) => void setNotificationPreference(enabled)}
          value={notificationsEnabled}
        />
        {notificationsEnabled
          ? NOTIFICATION_OPTIONS.map(([preferenceKey, labelKey, options]) => (
              <PreferenceSwitchItem
                key={preferenceKey}
                preferenceKey={preferenceKey}
                labelKey={labelKey}
                options={options}
                failedKey="settings.notifications.saveFailed"
              />
            ))
          : null}
        {Platform.OS === 'android' ? (
          <Section.Item
            label={t('notifications.android.systemSettings')}
            onPress={openNotificationSettings}
          />
        ) : isNotificationPermissionBlocked ? (
          <Section.Item
            label={t('settings.notifications.completion.systemSettings')}
            onPress={openSystemSettings}
          />
        ) : null}
      </Section>

      <Section title={t('backgroundRun.title')}>
        {supportsContinuedProcessing || Platform.OS === 'android' ? (
          <PreferenceSwitchItem
            preferenceKey={
              Platform.OS === 'ios'
                ? 'app.ios_continued_processing.enabled'
                : 'app.android_background_service.enabled'
            }
            labelKey="settings.notifications.continuedProcessing.title"
            descriptionKey={
              Platform.OS === 'ios'
                ? 'settings.notifications.continuedProcessing.description'
                : 'backgroundRun.android.serviceDescription'
            }
            failedKey="backgroundRun.saveFailed"
            options={{ optimistic: false }}
          />
        ) : null}
        {Platform.OS === 'ios' ? (
          <Section.SwitchItem
            label={t('settings.notifications.liveActivity.title')}
            description={liveActivityDescription}
            accessibilityHint={liveActivityDescription}
            value={isLiveActivityEnabled}
            onValueChange={(enabled) =>
              void feedback(() => setLiveActivityEnabled(enabled), {
                failure: t('settings.notifications.liveActivity.saveFailed'),
              })
            }
          />
        ) : null}
        {Platform.OS === 'ios' &&
        isLiveActivityEnabled &&
        settings?.liveActivitiesEnabled === false ? (
          <Section.Item
            label={t('settings.notifications.completion.systemSettings')}
            onPress={openSystemSettings}
          />
        ) : null}
        {Platform.OS === 'ios' ? (
          <Section.SwitchItem
            label={t('backgroundRun.ios.audio')}
            description={t('backgroundRun.ios.audioGuide')}
            accessibilityHint={t('backgroundRun.ios.audioGuide')}
            value={audioConsent === true}
            onValueChange={(enabled) =>
              void feedback(() => setAudioConsent(enabled, { optimistic: false }), {
                failure: t('backgroundRun.saveFailed'),
              })
            }
          />
        ) : null}
      </Section>

      <Section>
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
        {Platform.OS === 'android' ? (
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
        ) : null}
        {Platform.OS === 'android' ? (
          <Section.Item label={t('backgroundRun.android.vendor')} onPress={openSystemSettings} />
        ) : (
          <Section.Item label={t('backgroundRun.settings')} onPress={openBackgroundSettings} />
        )}
      </Section>
    </SettingsScrollPage>
  );
}
