import { haptics } from '@cherrystudio/ui/haptics';
import { useAlert, useToast } from '@cherrystudio/ui/shell';
import { resolveScheme } from 'expo-linking';
import { getPermissionsAsync } from 'expo-notifications';
import { useRouter } from 'expo-router';
import { useEffect, useRef } from 'react';
import { Platform } from 'react-native';

import {
  usePreference,
  useBackgroundExecutionStatus,
  useMultiplePreferences,
} from '@/frontend/data/hooks';
import { useI18n } from '@/frontend/i18n';
import { getAppState, observeAppLifecycle } from '@/frontend/utils/appLifecycle';
import {
  hasEnabledReplyNotifications,
  REPLY_NOTIFICATION_PREFERENCES,
} from '@/shared/backgroundActivity/attention';
import { parseBackgroundTaskUrl } from '@/shared/backgroundActivity/taskLink';

import {
  isBackgroundTaskVisible,
  subscribeForegroundActivityAttention,
} from '../foregroundActivityAttention';
import { useBackgroundActivityNavigation } from '../useBackgroundActivityNavigation';

/** Isolates notification subscriptions from the root navigator's render surface. */
export function BackgroundActivityBridge() {
  useBackgroundActivityNavigation();
  const { toast } = useToast();
  const { alert } = useAlert();
  const { t } = useI18n();
  const router = useRouter();
  const status = useBackgroundExecutionStatus();
  const [notifications] = useMultiplePreferences(REPLY_NOTIFICATION_PREFERENCES);
  const shouldWaitForPermission =
    Platform.OS === 'ios' ? hasEnabledReplyNotifications(notifications) : notifications.enabled;
  const [hasSeenGuidance, setHasSeenGuidance] = usePreference('app.background_run_guidance.seen');
  const [audioConsent, setAudioConsent] = usePreference('app.background_audio.consent');
  const hasShownGuidance = useRef(false);
  const pendingAndroidGuidance = useRef(false);
  useEffect(() => {
    if (
      (Platform.OS === 'ios' ? audioConsent !== null : hasSeenGuidance) ||
      hasShownGuidance.current
    )
      return;
    const running = status === 'active' || status === 'limited';
    if (Platform.OS === 'android') {
      // Approval and manual control keep execution active. Never put optional settings over them.
      if (status === 'disabled') pendingAndroidGuidance.current = false;
      if (running) pendingAndroidGuidance.current = true;
      if (!pendingAndroidGuidance.current || status !== 'idle') return;
    } else if (!running) return;
    let cancelled = false;
    const showGuidance = () => {
      if (getAppState() !== 'active') return;
      const permissionCheck = shouldWaitForPermission
        ? getPermissionsAsync()
        : Promise.resolve(null);
      void permissionCheck
        .then((permission) => {
          // Let the native permission sheet settle before presenting guidance.
          if (
            cancelled ||
            hasShownGuidance.current ||
            permission?.status === 'undetermined' ||
            getAppState() !== 'active'
          )
            return;
          hasShownGuidance.current = true;
          if (Platform.OS === 'android') {
            toast.show({
              label: t('backgroundRun.android.tip'),
              placement: 'top',
              actions: [
                {
                  label: t('backgroundRun.settings'),
                  onPress: () => router.push('/settings/notifications'),
                },
              ],
            });
            void setHasSeenGuidance(true).catch(() => {});
            return;
          }
          const reportConsentFailure = () => {
            toast.show({ label: t('backgroundRun.saveFailed'), variant: 'danger' });
          };
          // Only an explicit confirmation grants audio consent.
          void setAudioConsent(false, { optimistic: false }).catch(reportConsentFailure);
          alert.confirm({
            title: t('backgroundRun.title'),
            description: t('backgroundRun.ios.audioGuide'),
            confirmLabel: t('backgroundRun.ios.enable'),
            onConfirm: () =>
              setAudioConsent(true, { optimistic: false }).catch(reportConsentFailure),
          });
        })
        .catch(() => {});
    };
    showGuidance();
    const changes = observeAppLifecycle({ onActive: showGuidance });
    const focus =
      Platform.OS === 'android' ? observeAppLifecycle({ onFocus: showGuidance }) : undefined;
    return () => {
      cancelled = true;
      changes.remove();
      focus?.remove();
    };
  }, [
    alert,
    audioConsent,
    hasSeenGuidance,
    shouldWaitForPermission,
    router,
    setAudioConsent,
    setHasSeenGuidance,
    status,
    t,
    toast,
  ]);
  useEffect(
    () =>
      subscribeForegroundActivityAttention((attention) => {
        if (
          getAppState() !== 'active' ||
          isBackgroundTaskVisible(parseBackgroundTaskUrl(attention.url, resolveScheme({})))
        )
          return;
        haptics[attention.phase === 'failed' ? 'error' : 'attention']();
        toast.show({
          label: `${attention.title}: ${attention.detail}`,
          variant: attention.phase === 'failed' ? 'danger' : 'warning',
        });
      }),
    [toast],
  );
  return null;
}
