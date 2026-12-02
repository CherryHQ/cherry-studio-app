import { type DrawerContentComponentProps, Drawer } from 'expo-router/drawer';
import { useMemo } from 'react';
import { StyleSheet, useWindowDimensions } from 'react-native';
import type { LegacyPanGesture } from 'react-native-gesture-handler';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useUniwind } from 'uniwind';

import { useCanDockSidebar } from '@/frontend/appShell/layout';
import {
  useNavigationShellInteraction,
  useNavigationShellLayout,
} from '@/frontend/appShell/navigationShell';
import {
  resolveSidebarDrawer,
  resolveSidebarOverlayWidth,
  Sidebar,
  useSidebarColumn,
} from '@/frontend/appShell/sidebar';
import { SidebarSearchPanel } from '@/frontend/features/search/SidebarSearchPanel';
import { useThemeColor } from '@/frontend/hooks/useThemeColor';
import { appSidebar } from '@/frontend/utils/constants';

// Keep a stable render callback and render Sidebar as a component so React owns
// its hook lifecycle.
function renderSidebar(props: DrawerContentComponentProps) {
  return <Sidebar navigation={props.navigation} searchPanel={SidebarSearchPanel} />;
}

// Module-level so the drawer's memoized pan gesture is not rebuilt per render.
// The swipe commits after native horizontal scroll surfaces in chat have had
// their chance to claim the touch (see appSidebar.swipeActivationDistance). The
// vertical fail distance scales with it so the accepted swipe angle stays the
// same as the library default; vertical intent is already claimed earlier by
// the message list.
function configureDrawerGesture(gesture: LegacyPanGesture) {
  const distance = appSidebar.swipeActivationDistance;
  return gesture.activeOffsetX([-distance, distance]).failOffsetY([-distance, distance]);
}

export default function SidebarDrawer() {
  const { width } = useWindowDimensions();
  const outerInsets = useSafeAreaInsets();
  const canDock = useCanDockSidebar();
  const { theme } = useUniwind();
  const { column } = useSidebarColumn();
  const { isCompactDrawerLeading, shellMode } = useNavigationShellLayout();
  const { dragState } = useNavigationShellInteraction();
  const [backgroundColor, sidebarColor, sidebarBorderColor, overlayColor] = useThemeColor([
    'background',
    'sidebar',
    'sidebar-border',
    'scrim',
  ]);
  const overlayWidth = resolveSidebarOverlayWidth(width, outerInsets.right);
  const { drawerType, drawerStyle } = resolveSidebarDrawer(
    canDock ? { kind: 'inactive' } : column,
    overlayWidth,
    canDock,
  );
  const drawerWidth = 'width' in drawerStyle ? drawerStyle.width : undefined;
  const swipeEnabled =
    shellMode !== 'wide-rail' && column.kind === 'overlay' && isCompactDrawerLeading && !dragState;

  const screenOptions = useMemo(
    () => ({
      configureGestureHandler: configureDrawerGesture,
      drawerStyle: {
        backgroundColor: theme === 'dark' ? sidebarColor : backgroundColor,
        borderEndColor: sidebarBorderColor,
        borderEndWidth: StyleSheet.hairlineWidth,
        ...drawerStyle,
      },
      drawerType,
      headerShown: false,
      overlayColor,
      sceneStyle: {
        backgroundColor,
        overflow: 'hidden' as const,
      },
      swipeEdgeWidth: width,
      swipeEnabled,
      swipeMinDistance: 44,
    }),
    // `drawerStyle` currently sets only `width`; track `drawerWidth` so object identity stays stable.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      backgroundColor,
      drawerType,
      drawerWidth,
      overlayColor,
      sidebarBorderColor,
      sidebarColor,
      swipeEnabled,
      theme,
      width,
    ],
  );

  return (
    <Drawer drawerContent={renderSidebar} screenOptions={screenOptions}>
      <Drawer.Screen name="(main)" />
    </Drawer>
  );
}
