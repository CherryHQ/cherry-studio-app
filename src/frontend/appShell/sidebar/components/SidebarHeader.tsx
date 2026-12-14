import ChevronDownIcon from '@cherrystudio/app-icons/icons/chevron-down';
import SearchIcon from '@cherrystudio/app-icons/icons/search';
import XIcon from '@cherrystudio/app-icons/icons/x';
import { ActionMenu, type MenuItem, Surface } from '@cherrystudio/ui/components';
import { ContentStack, Inline } from '@cherrystudio/ui/layout';
import { EdgeScrim } from '@cherrystudio/ui/materials';
import { useRouter } from 'expo-router';
import { type ReactNode, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useResolveClassNames, useUniwind } from 'uniwind';

import { useChatSource } from '@/frontend/appShell/navigation/chat';
import { useUuRemoteAction } from '@/frontend/appShell/uuRemote';
import { useDesktopConnections } from '@/frontend/hooks/useDesktopConnections';
import { useThemeColor } from '@/frontend/hooks/useThemeColor';
import { appSidebar } from '@/frontend/utils/constants';

import { useSidebarActions } from '../context';
import { useSidebarDesktopPrewarm } from '../hooks/useSidebarDesktopPrewarm';
import { useSidebarHeaderTop } from '../hooks/useSidebarHeaderTop';
import { useSidebarColumn } from '../SidebarColumn';
import { useSidebarSelectionSnapshot } from '../SidebarSelectionProvider';
import { getSidebarSurface } from '../sidebarSurface';
import { SidebarPressable } from './SidebarPressable';
import { SidebarTitle } from './SidebarTitle';

/**
 * Brand row floating over the body, which scrolls underneath it. The gradient
 * dissolves rows as they rise past the title instead of cutting them at a hard
 * edge.
 *
 * `box-none` on the container: the band itself must not eat touches meant for
 * the rows underneath.
 */
export function SidebarHeader() {
  const { t } = useTranslation();
  const { closeDrawer, openSearch } = useSidebarActions('SidebarHeader');
  const { column } = useSidebarColumn();
  const disabled = useSidebarSelectionSnapshot((state) => state.isSelecting || state.isDeleting);
  const insets = useSafeAreaInsets();
  const rowTop = useSidebarHeaderTop();
  const rowBottom = rowTop + appSidebar.headerRowHeight;
  const headerInset = rowBottom + appSidebar.headerGapY;
  const showCloseButton = column.kind === 'overlay';
  const { theme } = useUniwind();
  const surface = getSidebarSurface(theme);
  const surfaceColor = useThemeColor(surface.token);
  const { backgroundColor: transparentSurfaceColor } = useResolveClassNames(
    surface.transparentClassName,
  );

  return (
    <View className="absolute top-0 right-0 left-0" pointerEvents="box-none">
      {/* Match the body's top inset so the first resting row stays outside the fade. */}
      <EdgeScrim
        colors={[surfaceColor, surfaceColor, transparentSurfaceColor ?? 'transparent']}
        locations={[0, rowBottom / headerInset, 1]}
        pointerEvents="none"
        style={{ height: headerInset }}
      />
      <View
        className="absolute right-0 left-0 flex-row items-center gap-2 px-5"
        style={{
          height: appSidebar.headerRowHeight,
          paddingLeft: 20 + insets.left,
          top: rowTop,
        }}
      >
        <SidebarDeviceTitle />
        {openSearch ? (
          <ContentStack size="fixed">
            <Surface interactive shape="circle">
              <SidebarPressable
                accessibilityLabel={t('session.search.placeholder')}
                accessibilityRole="button"
                accessibilityState={{ disabled }}
                disabled={disabled}
                hitSlop={4}
                onPress={openSearch}
                className="items-center justify-center"
                style={{ height: appSidebar.headerRowHeight, width: appSidebar.headerRowHeight }}
                testID="sidebar-search"
              >
                <SearchIcon className="size-5 text-sidebar-foreground" />
              </SidebarPressable>
            </Surface>
          </ContentStack>
        ) : null}
        {showCloseButton ? (
          <ContentStack size="fixed">
            <Surface interactive shape="circle">
              <SidebarPressable
                accessibilityLabel={t('navigation.closeSidebar')}
                accessibilityRole="button"
                accessibilityState={{ disabled }}
                disabled={disabled}
                hitSlop={4}
                onPress={closeDrawer}
                className="items-center justify-center"
                style={{ height: appSidebar.headerRowHeight, width: appSidebar.headerRowHeight }}
                testID="sidebar-close"
              >
                <XIcon className="size-5 text-sidebar-foreground" />
              </SidebarPressable>
            </Surface>
          </ContentStack>
        ) : null}
      </View>
    </View>
  );
}

const brand = 'Cherry Studio';
/** The disclosure chevron (`size-4`) and its `gap-1` leading space. */
const chevronWidth = 20;

/**
 * The title names whose chats the drawer shows: the brand for this phone, or the selected desktop.
 * Once a desktop is paired it becomes the device switcher; until then it stays plain text.
 */
function SidebarDeviceTitle() {
  const { t } = useTranslation();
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
  const [width, setWidth] = useState(0);
  const frame = (content: ReactNode) => (
    <Inline
      align="stretch"
      size="remaining"
      onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
    >
      {content}
    </Inline>
  );
  if (!connections.length) return frame(<SidebarTitle name={name} width={width} />);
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
  return frame(
    <ActionMenu items={disabled ? [] : items}>
      <View
        accessibilityLabel={t('navigation.deviceSwitcher', { name })}
        accessibilityRole="button"
        accessibilityState={{ disabled }}
        className="min-w-0 flex-row items-center gap-1"
        testID="sidebar-device-switcher"
      >
        <SidebarTitle name={name} width={Math.max(0, width - chevronWidth)} />
        <ChevronDownIcon className="size-4 shrink-0 text-muted-foreground" strokeWidth={2} />
      </View>
    </ActionMenu>,
  );
}
