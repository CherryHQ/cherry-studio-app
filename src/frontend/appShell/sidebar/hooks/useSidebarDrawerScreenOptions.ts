import { useDrawerAppearance } from '@cherrystudio/ui/layout';

import { useCanDockSidebar } from '@/frontend/appShell/layout';
import {
  useHasLocalEdgeBack,
  useNavigationShellInteraction,
  useNavigationShellLayout,
  useNavigationShellRoute,
  useNavigationShellVisibility,
} from '@/frontend/appShell/navigationShell/state';

import { useSidebarColumn } from '../SidebarColumn';

/** Memoizes Expo Router Drawer `screenOptions` across navigation and layout changes. */
export function useSidebarDrawerScreenOptions() {
  const canDock = useCanDockSidebar();
  const { column } = useSidebarColumn();
  const { shellMode } = useNavigationShellLayout();
  const { isCompactDrawerLeading } = useNavigationShellRoute();
  const { isShellNavVisible } = useNavigationShellVisibility();
  const { dragState } = useNavigationShellInteraction();
  const hasLocalEdgeBack = useHasLocalEdgeBack();
  return useDrawerAppearance({
    canDock,
    column,
    hasLocalEdgeBack,
    allowSwipe:
      shellMode !== 'wide-rail' && isCompactDrawerLeading && isShellNavVisible && !dragState,
  });
}
