import type {
  DockDragController,
  DockRect,
  NavDragLayout as DockDragLayout,
  NavDragMetrics,
  NavDragPosition,
} from '@cherrystudio/ui/components';
import type { Href } from 'expo-router';
import { NavigationContext } from 'expo-router/react-navigation';
import {
  type ContextType,
  createContext,
  use,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
} from 'react';

import type { NavigationDockPinId } from '@/shared/data/preference/preferenceSchema';

import type { NavDestinationId, NavTabId } from './dockTabs';
import type { NavigationShellMode } from './shellMode';

export {
  canPinTab,
  canUnpinTab,
  CHAT_ROOT_ROUTE_NAMES,
  DEFAULT_PINNED_TABS,
  getNavHref,
  getNavStackRoute,
  getNavTitleKey,
  isRootNavPathname,
  isUnpinnedModuleRoot,
  MAX_DOCK_TABS,
  MAX_MIDDLE_TABS,
  MORE_MODULE_IDS,
  NAV_DESTINATION_IDS,
  NAV_ROUTE_MANIFEST,
  normalizePinnedTabs,
  pinTab,
  reorderPinnedTab,
  resolveActiveDockTab,
  resolveCompactLeadingAction,
  resolveDockDragPreview,
  resolveDockTabs,
  resolveMoreModules,
  resolveNavDestination,
  unpinTab,
  WIDE_RAIL_DESTINATIONS,
  type DockDragPreviewInput,
  type DockDragPreviewState,
  type MoreModuleId,
  type NavDestinationId,
  type NavRouteSpec,
  type NavTabId,
} from './dockTabs';
export {
  DEFAULT_FLOATING_DOCK_ROW_HEIGHT,
  DEFAULT_IOS_FLOATING_DOCK_ROW_HEIGHT,
  FILES_MASTER_WIDTH,
  FLOATING_DOCK_ANDROID_BOTTOM_GAP,
  FLOATING_DOCK_CLEARANCE_GAP,
  FLOATING_DOCK_MIN_BOTTOM_PADDING,
  IOS_FLOATING_DOCK_CLEARANCE_GAP,
  resolveFloatingDockBottomPadding,
  resolveFloatingDockClearance,
  resolveNavigationShellMode,
  VERTICAL_RAIL_WIDTH,
  WIDE_RAIL_WIDTH,
  type NavigationShellMode,
} from './shellMode';
export type { SidebarNavDestination } from './navRouteManifest';

export type NavPinPopoverState = {
  id: NavigationDockPinId;
  source: 'dock' | 'more';
  x: number;
  y: number;
};

/** Discrete drag metadata kept in React state; continuous coordinates live in SharedValues. */
export type NavDragState = NavDragMetrics & {
  id: NavigationDockPinId;
  source: 'dock' | 'more';
};

export type NavDragLayout = DockDragLayout<NavigationDockPinId>;
type NavigationShellDragController = DockDragController<NavigationDockPinId>;
export const NavigationShellDragContext = createContext<NavigationShellDragController | null>(null);

export type NavigationNavigateOptions = {
  push?: boolean;
};

export type MiddleColumnSource = 'files' | 'sidebar';

export type MainStackRouterLike = {
  dismiss: (count?: number) => void;
  dismissTo: (href: Href) => void;
  push: (href: Href) => void;
  replace: (href: Href) => void;
};

export type MainNavigatorHandler = (
  id: NavDestinationId,
  router: MainStackRouterLike,
  href: Href,
) => boolean;

export type NavigationShellLayoutState = {
  isFileListCollapsed: boolean;
  isOnboardingBlocking: boolean;
  middleColumnWidth: number;
  pinnedTabs: NavigationDockPinId[];
  restingDockClearance: number;
  restingDockHeight: number;
  shellMode: NavigationShellMode;
};

export type NavigationShellRouteState = {
  isCompactDrawerLeading: boolean;
  isDrawerOverlayEligible: boolean;
  isSettingsRoute: boolean;
};

export type NavigationShellVisibilityState = {
  dockClearance: number;
  isDockVisible: boolean;
  isShellNavVisible: boolean;
  isVerticalRailVisible: boolean;
};

export type NavigationShellState = NavigationShellLayoutState &
  NavigationShellRouteState &
  NavigationShellVisibilityState & {
    activeDestination: NavDestinationId | undefined;
    activeDockTab: NavTabId | undefined;
    isAtRoot: boolean;
  };

export type NavigationShellActions = {
  closePinPopover: () => void;
  endDrag: (commit: boolean) => void;
  getBackFallbackHref: () => Href;
  invokeLocalBackHandler: () => boolean;
  navigateToDestination: (id: NavDestinationId, options?: NavigationNavigateOptions) => void;
  openPinPopover: (popover: NavPinPopoverState) => void;
  pinTabToDock: (id: NavigationDockPinId, insertIndex?: number) => boolean;
  registerDockRect: (rect: DockRect | null) => void;
  registerHideDock: () => () => void;
  registerLocalBackHandler: (handler: () => void) => () => void;
  registerMainNavigator: (handler: MainNavigatorHandler | null) => void;
  reorderMiddleTab: (id: NavigationDockPinId, targetIndex: number) => void;
  reportDockHeight: (height: number) => void;
  reportMiddleColumnWidth: (source: MiddleColumnSource, width: number) => void;
  setFileListCollapsed: (collapsed: boolean) => void;
  toggleFileListCollapsed: () => void;
  unpinTabFromDock: (id: NavigationDockPinId) => boolean;
};

export type NavigationShellInteraction = {
  dragPosition: NavDragPosition;
  dragState: NavDragState | null;
  popover: NavPinPopoverState | null;
};

export type NavigationShellContextValue = NavigationShellState & NavigationShellActions;

export const NavigationShellContext = createContext<NavigationShellState | null>(null);
export const NavigationShellLayoutContext = createContext<NavigationShellLayoutState | null>(null);
export const NavigationShellRouteContext = createContext<NavigationShellRouteState | null>(null);
export const NavigationShellVisibilityContext =
  createContext<NavigationShellVisibilityState | null>(null);
export const NavigationShellActionsContext = createContext<NavigationShellActions | null>(null);
export const NavigationShellInteractionContext = createContext<NavigationShellInteraction | null>(
  null,
);
export const NavigationShellLocalBackContext = createContext<boolean>(false);

export function useOptionalNavigationShell(): NavigationShellState | null {
  return use(NavigationShellContext);
}

/**
 * Subscribes only to structural shell layout and root drawer/settings flags so route switches
 * between compact root tabs do not cascade re-renders into wrappers and sidebars.
 */
export function useOptionalNavigationShellLayout(): NavigationShellLayoutState | null {
  const layout = use(NavigationShellLayoutContext);
  if (layout) return layout;
  const shell = use(NavigationShellContext);
  if (!shell) return null;
  return {
    isFileListCollapsed: shell.isFileListCollapsed,
    isOnboardingBlocking: shell.isOnboardingBlocking,
    middleColumnWidth: shell.middleColumnWidth,
    pinnedTabs: shell.pinnedTabs,
    restingDockClearance: shell.restingDockClearance,
    restingDockHeight: shell.restingDockHeight,
    shellMode: shell.shellMode,
  };
}

export function useNavigationShellLayout(): NavigationShellLayoutState {
  const layout = useOptionalNavigationShellLayout();
  if (!layout) {
    throw new Error('useNavigationShellLayout must be used inside NavigationShellProvider');
  }
  return layout;
}

/**
 * Subscribes only to route-derived drawer/settings flags so layout-only consumers stay idle
 * across secondary pushes, unpinned module visits, and settings navigation.
 */
export function useOptionalNavigationShellRoute(): NavigationShellRouteState | null {
  const route = use(NavigationShellRouteContext);
  if (route) return route;
  const shell = use(NavigationShellContext);
  if (!shell) return null;
  return {
    isCompactDrawerLeading: shell.isCompactDrawerLeading,
    isDrawerOverlayEligible: shell.isDrawerOverlayEligible,
    isSettingsRoute: shell.isSettingsRoute,
  };
}

export function useNavigationShellRoute(): NavigationShellRouteState {
  const route = useOptionalNavigationShellRoute();
  if (!route) {
    throw new Error('useNavigationShellRoute must be used inside NavigationShellProvider');
  }
  return route;
}

export function useOptionalNavigationShellVisibility(): NavigationShellVisibilityState | null {
  return use(NavigationShellVisibilityContext);
}

export function useNavigationShellVisibility(): NavigationShellVisibilityState {
  const visibility = useOptionalNavigationShellVisibility();
  if (!visibility) {
    throw new Error('useNavigationShellVisibility must be used inside NavigationShellProvider');
  }
  return visibility;
}

export function useOptionalNavigationShellActions(): NavigationShellActions | null {
  return use(NavigationShellActionsContext);
}

export function useNavigationShellActions(): NavigationShellActions {
  const actions = use(NavigationShellActionsContext);
  if (!actions) {
    throw new Error('useNavigationShellActions must be used inside NavigationShellProvider');
  }
  return actions;
}

export function useNavigationShellInteraction(): NavigationShellInteraction {
  const interaction = use(NavigationShellInteractionContext);
  if (!interaction) {
    throw new Error('useNavigationShellInteraction must be used inside NavigationShellProvider');
  }
  return interaction;
}

export function useNavigationShell(): NavigationShellContextValue {
  const state = use(NavigationShellContext);
  const actions = use(NavigationShellActionsContext);
  if (!state || !actions) {
    throw new Error('useNavigationShell must be used inside NavigationShellProvider');
  }
  return useMemo(() => ({ ...state, ...actions }), [actions, state]);
}

const FALLBACK_NAVIGATION_CONTEXT = createContext<
  ContextType<typeof NavigationContext> | undefined
>(undefined);

function useFocusedShellRegistration(
  active: boolean,
  register: (() => () => void) | undefined,
): void {
  const navigation = use(NavigationContext ?? FALLBACK_NAVIGATION_CONTEXT);

  useEffect(() => {
    if (!active || !register) return;
    if (
      !navigation ||
      typeof navigation.isFocused !== 'function' ||
      typeof navigation.addListener !== 'function'
    ) {
      return register();
    }

    let unregister: (() => void) | undefined;
    const acquire = () => {
      if (!unregister) {
        unregister = register();
      }
    };
    const release = () => {
      if (!unregister) return;
      const cleanup = unregister;
      unregister = undefined;
      cleanup();
    };

    if (navigation.isFocused()) {
      acquire();
    }
    const unsubscribeFocus = navigation.addListener('focus', acquire);
    const unsubscribeBlur = navigation.addListener('blur', release);

    return () => {
      unsubscribeFocus();
      unsubscribeBlur();
      release();
    };
  }, [active, navigation, register]);
}

/**
 * Hides the compact floating dock while temporary overlays/composers own the bottom edge of a
 * focused screen, releasing the registration if another route covers it in the stack.
 */
export function useHideFloatingDock(hidden: boolean): void {
  const register = useOptionalNavigationShellActions()?.registerHideDock;
  useFocusedShellRegistration(hidden, register);
}

/**
 * Registers a focus-scoped back handler for an in-screen layer (such as a folder drill-down)
 * so iOS edge-back and sidebar drawer coordination know a local back step takes priority.
 */
export function useLocalEdgeBack(onBack: () => void, enabled = true): void {
  const registerLocalBackHandler = useOptionalNavigationShellActions()?.registerLocalBackHandler;
  const onBackRef = useRef(onBack);
  useLayoutEffect(() => {
    onBackRef.current = onBack;
  });

  const register = useMemo(
    () =>
      registerLocalBackHandler
        ? () => registerLocalBackHandler(() => onBackRef.current())
        : undefined,
    [registerLocalBackHandler],
  );

  useFocusedShellRegistration(enabled, register);
}

/** Returns whether any focused screen currently owns an active local edge-back handler. */
export function useHasLocalEdgeBack(): boolean {
  return use(NavigationShellLocalBackContext);
}
/** Reports a permanent middle column width so BottomSheets center inside the open pane. */
export function useReportMiddleColumnWidth(source: MiddleColumnSource, width: number): void {
  const report = useOptionalNavigationShellActions()?.reportMiddleColumnWidth;

  useEffect(() => {
    if (!report) return;
    report(source, width);
    return () => {
      report(source, 0);
    };
  }, [report, source, width]);
}

/** Extra bottom padding above `insets.bottom` so scrollable roots and composers clear the dock. */
export function useNavigationDockClearance(): number {
  const visibility = useOptionalNavigationShellVisibility();
  return visibility?.dockClearance ?? 0;
}

/** Stable compact-dock bottom clearance for root screens so secondary pushes/pops never reflow. */
export function useRootNavigationDockClearance(): number {
  const layout = useOptionalNavigationShellLayout();
  return layout?.restingDockClearance ?? 0;
}
export type { DockRect, NavDragMetrics, NavDragPosition } from '@cherrystudio/ui/components';
