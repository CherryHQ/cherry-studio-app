import BellIcon from '@cherrystudio/app-icons/icons/bell';
import { ActivityDot, Drawer, NavigationDock } from '@cherrystudio/ui/components';
import { ContentStack } from '@cherrystudio/ui/layout';
import { Surface } from '@cherrystudio/ui/materials';
import { usePathname, useRouter } from 'expo-router';
import { memo, useSyncExternalStore } from 'react';
import { Platform } from 'react-native';

import { useAppUpdateUnreadCount } from '@/frontend/appShell/appUpdate/notifications';
import { useBackendModule, useQuery } from '@/frontend/data';
import { useI18n } from '@/frontend/i18n';

type Props = { rail?: boolean; beforeOpen?: () => void; disabled?: boolean };

export const NotificationButton = memo(function NotificationButton({
  rail,
  beforeOpen,
  disabled,
}: Props) {
  const { t, format } = useI18n();
  const router = useRouter();
  const path = usePathname();
  const notifications = useBackendModule('notifications');
  const scope = useSyncExternalStore(notifications.subscribe, () => notifications.getState().scope);
  const { data: count } = useQuery('/notifications/unread-count', {
    query: { scope },
    enabled: !!scope,
  });
  const updateUnread = useAppUpdateUnreadCount();
  if (Platform.OS !== 'ios' && Platform.OS !== 'android') return null;
  const total = (count ?? 0) + updateUnread;
  const title = t('notificationCenter.title');
  const label = total
    ? t('notificationCenter.unreadLabel', { total: format.number(total) })
    : title;
  const active = path === '/notifications' || path.startsWith('/notifications/');

  function open() {
    beforeOpen?.();
    if (path === '/notifications') return;
    if (active || path === '/settings' || path.startsWith('/settings/'))
      router.dismissTo('/notifications');
    else router.navigate('/notifications');
  }

  return (
    <ContentStack size="fixed">
      {rail ? (
        <NavigationDock.Action
          accessibilityLabel={label}
          icon={BellIcon}
          selected={active}
          onPress={open}
          testID="wide-rail-notifications"
        />
      ) : (
        <Surface interactive shape="circle" tone="chrome">
          <Drawer.Button
            accessibilityLabel={label}
            accessibilityRole="button"
            accessibilityState={{ disabled }}
            disabled={disabled}
            onPress={open}
            variant="header"
            testID="sidebar-notifications"
          >
            <Drawer.Glyph icon={BellIcon} />
          </Drawer.Button>
        </Surface>
      )}
      {total ? <ActivityDot placement="corner" tone="destructive" /> : null}
    </ContentStack>
  );
});
