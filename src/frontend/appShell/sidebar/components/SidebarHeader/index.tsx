import SearchIcon from '@cherrystudio/app-icons/icons/search';
import XIcon from '@cherrystudio/app-icons/icons/x';
import { Drawer, type MenuItem } from '@cherrystudio/ui/components';
import { ContentStack } from '@cherrystudio/ui/layout';
import { Surface } from '@cherrystudio/ui/materials';
import { useRouter } from 'expo-router';
import { memo } from 'react';

import { useChatHeaderHeight } from '@/frontend/appShell/layout';
import { useChatSource } from '@/frontend/appShell/navigation/chat';
import { useOptionalNavigationShellLayout } from '@/frontend/appShell/navigationShell/state';
import { NotificationButton } from '@/frontend/appShell/notifications';
import { useUuRemoteAction } from '@/frontend/appShell/uuRemote';
import { useDesktopConnections } from '@/frontend/hooks/useDesktopConnections';
import { useI18n } from '@/frontend/i18n';

import { useSidebarActions } from '../../context';
import { useSidebarDesktopPrewarm } from '../../hooks/useSidebarDesktopPrewarm';
import { useSidebarPresence } from '../../hooks/useSidebarPresence';
import { useSidebarColumn } from '../../SidebarColumn';
import { useSidebarSelectionSnapshot } from '../../SidebarSelectionProvider';

/**
 * Brand row floating over the body, which scrolls underneath it. The gradient
 * dissolves rows as they rise past the title instead of cutting them at a hard
 * edge.
 *
 * `box-none` on the container: the band itself must not eat touches meant for
 * the rows underneath.
 */
export const SidebarHeader = memo(function SidebarHeader({ overPhoto }: { overPhoto?: boolean }) {
  const { t } = useI18n();
  const { closeDrawer, openSearch, prepareAccountNavigation } = useSidebarActions('SidebarHeader');
  const { column } = useSidebarColumn();
  const wide = useOptionalNavigationShellLayout()?.shellMode === 'wide-rail';
  const disabled = useSidebarSelectionSnapshot((state) => state.isSelecting || state.isDeleting);
  const headerHeight = useChatHeaderHeight();
  const showCloseButton = column.kind === 'overlay';
  return (
    <Drawer.Header headerHeight={headerHeight} overPhoto={overPhoto}>
      <SidebarDeviceTitle />
      {!wide && <NotificationButton beforeOpen={prepareAccountNavigation} disabled={disabled} />}
      {openSearch ? (
        <ContentStack size="fixed">
          <Surface interactive shape="circle" tone="chrome">
            <Drawer.Button
              accessibilityLabel={t('session.search.placeholder')}
              accessibilityRole="button"
              accessibilityState={{ disabled }}
              disabled={disabled}
              onPress={openSearch}
              variant="header"
              testID="sidebar-search"
            >
              <Drawer.Glyph icon={SearchIcon} />
            </Drawer.Button>
          </Surface>
        </ContentStack>
      ) : null}
      {showCloseButton ? (
        <ContentStack size="fixed">
          <Surface interactive shape="circle" tone="chrome">
            <Drawer.Button
              accessibilityLabel={t('navigation.closeSidebar')}
              accessibilityRole="button"
              accessibilityState={{ disabled }}
              disabled={disabled}
              onPress={closeDrawer}
              variant="header"
              testID="sidebar-close"
            >
              <Drawer.Glyph icon={XIcon} />
            </Drawer.Button>
          </Surface>
        </ContentStack>
      ) : null}
    </Drawer.Header>
  );
});

const brand = 'Cherry Studio';
/**
 * The title names whose chats the drawer shows: the brand for this phone, or the selected desktop.
 * Once a desktop is paired it becomes the device switcher; until then it stays plain text.
 */
function SidebarDeviceTitle() {
  const { t } = useI18n();
  const router = useRouter();
  const { closeDrawer, prepareExternalNavigation, returnToChat } =
    useSidebarActions('SidebarDeviceTitle');
  const { source, remoteTarget, remoteViewMode, selectDevice } = useChatSource();
  const { connections } = useDesktopConnections();
  useSidebarDesktopPrewarm(
    connections,
    remoteViewMode,
    source === 'remote' ? remoteTarget.connectionId : undefined,
  );
  const disabled = useSidebarSelectionSnapshot((state) => state.isSelecting || state.isDeleting);
  const current =
    source === 'remote'
      ? connections.find((connection) => connection.id === remoteTarget.connectionId)
      : undefined;
  const remoteDesktop = useUuRemoteAction(prepareExternalNavigation);
  const name = current?.name ?? brand;
  const active = useSidebarPresence() !== 'closed';
  if (!connections.length) return <Drawer.Title active={active} name={name} />;
  const items: MenuItem[] = [
    {
      id: 'device-local',
      checked: source !== 'remote',
      label: brand,
      onPress: () => {
        returnToChat();
        selectDevice();
      },
    },
    ...connections.map((connection) => ({
      id: `device-${connection.id}`,
      checked: source === 'remote' && connection.id === remoteTarget.connectionId,
      label: connection.name,
      onPress: () => {
        returnToChat();
        selectDevice(connection.id);
      },
    })),
    ...(current
      ? [
          {
            id: 'remote-desktop',
            label: t('uuRemote.open'),
            disabled: remoteDesktop.isOpening,
            onPress: () => {
              void remoteDesktop.open({ ...remoteTarget, page: 'chat', connectionId: current.id });
            },
          },
        ]
      : []),
    {
      id: 'manage-devices',
      label: t('navigation.manageDevices'),
      onPress: () => {
        closeDrawer();
        router.push('/devices');
      },
    },
  ];
  return (
    <Drawer.Title
      active={active}
      name={name}
      items={items}
      disabled={disabled}
      accessibilityLabel={t('navigation.deviceSwitcher', { name })}
      testID="sidebar-device-switcher"
    />
  );
}
