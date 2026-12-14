import { drawerMetrics } from '@cherrystudio/ui/layout';
import { useMemo } from 'react';
import { Platform, StyleSheet, useWindowDimensions } from 'react-native';
import type { LegacyPanGesture } from 'react-native-gesture-handler';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useUniwind } from 'uniwind';

import { useCanDockSidebar } from '@/frontend/appShell/layout';
import {
  useHasLocalEdgeBack,
  useNavigationShellInteraction,
  useNavigationShellLayout,
  useNavigationShellVisibility,
} from '@/frontend/appShell/navigationShell/state';
import { useThemeColor } from '@/frontend/hooks/useThemeColor';

import { resolveSidebarDrawer, resolveSidebarOverlayWidth } from '../resolveSidebarColumn';
import { useSidebarColumn } from '../SidebarColumn';

// Module-level so the drawer's memoized pan gesture is not rebuilt per render.
// The swipe commits after native horizontal scroll surfaces in chat have had
// their chance to claim the touch (see drawerMetrics.swipeActivationDistance). The
// vertical fail distance scales with it so the accepted swipe angle stays the
// same as the library default; vertical intent is already claimed earlier by
// the message list.
function configureDrawerGesture(gesture: LegacyPanGesture) {
  const distance = drawerMetrics.swipeActivationDistance;
  return gesture.activeOffsetX([-distance, distance]).failOffsetY([-distance, distance]);
}

/** Memoizes Expo Router Drawer `screenOptions` across navigation and layout changes. */
export function useSidebarDrawerScreenOptions() {
  const { width } = useWindowDimensions();
  const outerInsets = useSafeAreaInsets();
  const canDock = useCanDockSidebar();
  const { theme } = useUniwind();
  const { column } = useSidebarColumn();
  const { isCompactDrawerLeading, shellMode } = useNavigationShellLayout();
  const { isShellNavVisible } = useNavigationShellVisibility();
  const { dragState } = useNavigationShellInteraction();
  const hasLocalEdgeBack = useHasLocalEdgeBack();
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
  const drawerOpacity = 'opacity' in drawerStyle ? drawerStyle.opacity : undefined;
  const drawerPointerEvents =
    'pointerEvents' in drawerStyle ? drawerStyle.pointerEvents : undefined;
  const drawerPosition = 'position' in drawerStyle ? drawerStyle.position : undefined;
  const drawerWidth = drawerStyle.width;
  const swipeEnabled =
    shellMode !== 'wide-rail' &&
    column.kind === 'overlay' &&
    isCompactDrawerLeading &&
    isShellNavVisible &&
    !(Platform.OS === 'ios' && hasLocalEdgeBack) &&
    !dragState;

  return useMemo(
    () => ({
      configureGestureHandler: configureDrawerGesture,
      drawerStyle: {
        backgroundColor: theme === 'dark' ? sidebarColor : backgroundColor,
        borderEndColor: sidebarBorderColor,
        borderEndWidth: StyleSheet.hairlineWidth,
        ...(drawerOpacity !== undefined ? { opacity: drawerOpacity } : {}),
        ...(drawerPointerEvents !== undefined ? { pointerEvents: drawerPointerEvents } : {}),
        ...(drawerPosition !== undefined ? { position: drawerPosition } : {}),
        width: drawerWidth,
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
    [
      backgroundColor,
      drawerOpacity,
      drawerPointerEvents,
      drawerPosition,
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
}
