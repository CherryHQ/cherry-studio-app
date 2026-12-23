import { useMemo } from 'react';
import { Platform, StyleSheet, useWindowDimensions } from 'react-native';
import type { LegacyPanGesture } from 'react-native-gesture-handler';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useUniwind } from 'uniwind';

import { useThemeColor } from '../utils/use-theme-color';
import { drawerMetrics } from './drawer-metrics';
import {
  resolveSidebarDrawer,
  resolveSidebarOverlayWidth,
  type SidebarColumn,
} from './sidebar-column';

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

type DrawerAppearanceOptions = {
  column: SidebarColumn;
  canDock: boolean;
  hasLocalEdgeBack: boolean;
  allowSwipe: boolean;
};

/** The host owns which routes may open a drawer. Native back and drag gestures take precedence. */
export function useDrawerAppearance({
  column,
  canDock,
  hasLocalEdgeBack,
  allowSwipe,
}: DrawerAppearanceOptions) {
  const { width } = useWindowDimensions();
  const { right } = useSafeAreaInsets();
  const { theme } = useUniwind();
  const [backgroundColor, sidebarColor, sidebarBorderColor, overlayColor] = useThemeColor([
    'background',
    'sidebar',
    'sidebar-border',
    'scrim',
  ]);

  const overlayWidth = resolveSidebarOverlayWidth(width, right);
  const swipeEnabled =
    allowSwipe && column.kind === 'overlay' && !(Platform.OS === 'ios' && hasLocalEdgeBack);
  return useMemo(() => {
    const { drawerType, drawerStyle } = resolveSidebarDrawer(
      canDock ? { kind: 'inactive' } : column,
      overlayWidth,
      canDock,
    );
    return {
      configureGestureHandler: configureDrawerGesture,
      drawerStyle: {
        backgroundColor: theme === 'dark' ? sidebarColor : backgroundColor,
        ...(drawerType === 'permanent'
          ? {
              borderEndColor: sidebarBorderColor,
              borderEndWidth: StyleSheet.hairlineWidth,
            }
          : undefined),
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
    };
  }, [
    backgroundColor,
    canDock,
    column,
    overlayColor,
    overlayWidth,
    sidebarBorderColor,
    sidebarColor,
    swipeEnabled,
    theme,
    width,
  ]);
}
