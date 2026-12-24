import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { AppState } from 'react-native';

import { usePrivacyConsentPending } from '@/frontend/appShell/privacy';
import { useBackendModule } from '@/frontend/data';

/** Mounted once after startup. Backgrounding never schedules a worker or a system notification. */
export function NotificationSync() {
  const pending = usePrivacyConsentPending();
  const notifications = useBackendModule('notifications');
  const { i18n } = useTranslation();
  const language = i18n.resolvedLanguage ?? i18n.language;
  useEffect(() => {
    if (pending) return;
    const disconnect = notifications.connect(language);
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') void notifications.refresh();
    });
    return () => {
      subscription.remove();
      disconnect();
    };
  }, [language, notifications, pending]);
  return null;
}
