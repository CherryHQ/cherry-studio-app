import { useEffect } from 'react';

import { usePrivacyConsentPending } from '@/frontend/appShell/privacy';
import { useBackendModule } from '@/frontend/data';
import { useI18n } from '@/frontend/i18n';
import { observeAppLifecycle } from '@/frontend/utils/appLifecycle';

/** Mounted once after startup. Backgrounding never schedules a worker or a system notification. */
export function NotificationSync() {
  const pending = usePrivacyConsentPending();
  const notifications = useBackendModule('notifications');
  const { locale } = useI18n();
  useEffect(() => {
    if (pending) return;
    const disconnect = notifications.connect(locale);
    const subscription = observeAppLifecycle({ onActive: () => void notifications.refresh() });
    return () => {
      subscription.remove();
      disconnect();
    };
  }, [locale, notifications, pending]);
  return null;
}
