import { haptics } from '@cherrystudio/ui/haptics';
import { useToast } from '@cherrystudio/ui/shell';
import { type Href, usePathname, useRouter } from 'expo-router';
import {
  type PropsWithChildren,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useTranslation } from 'react-i18next';
import { Keyboard, Platform, useWindowDimensions } from 'react-native';
import { useSharedValue } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useFoldRegionLayout, useWindowClass } from '@/frontend/appShell/layout';
import { useFirstUseAdmission } from '@/frontend/appShell/navigation';
import { usePreference } from '@/frontend/data/hooks/usePreference';
import { isLiquidGlassAvailable } from '@/frontend/utils/constants';
import type { NavigationPinTabId } from '@/shared/data/preference/preferenceSchema';

import {
  canPinTab,
  canUnpinTab,
  getNavHref,
  hasDockPopoverActions,
  isRootNavPathname,
  isUnpinnedModuleRoot,
  type NavDestinationId,
  normalizePinnedTabs,
  pinTab,
  reorderPinnedTab,
  resolveActiveDockTab,
  resolveCompactLeadingAction,
  resolveNavDestination,
  unpinTab,
} from './dockTabs';
import { sameDragMetrics } from './dragMetrics';
import {
  DEFAULT_FLOATING_DOCK_ROW_HEIGHT,
  DEFAULT_IOS_NATIVE_TAB_BAR_HEIGHT,
  resolveFloatingDockClearance,
  resolveNavigationShellMode,
  usesNativeCompactTabBar,
} from './shellMode';
import {
  DEFAULT_TAB_BAR_INLINE_METRICS,
  type DockRect,
  type MainNavigatorHandler,
  type MiddleColumnSource,
  type NavDragLayout,
  type NavDragMetrics,
  type NavDragState,
  NavigationShellDragContext,
  type NavigationNavigateOptions,
  type NavigationShellActions,
  NavigationShellActionsContext,
  NavigationShellContext,
  type NavigationShellInteraction,
  NavigationShellInteractionContext,
  NavigationShellLayoutContext,
  type NavigationShellLayoutState,
  NavigationShellLocalBackContext,
  type NavigationShellState,
  NavigationShellTabBarInlineContext,
  NavigationShellTabBarMinimizeContext,
  NavigationShellVisibilityContext,
  type NavigationShellVisibilityState,
  type NavPinPopoverState,
  type TabBarInlineMetrics,
} from './state';

export function NavigationShellProvider({ children }: PropsWithChildren) {
  const [rawPinnedTabs, setRawPinnedTabs] = usePreference('ui.navigation.pinned_tabs');
  const pathname = usePathname();
  const router = useRouter();
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const windowClass = useWindowClass();
  const fold = useFoldRegionLayout('window')?.fold ?? null;
  const { toast } = useToast();
  const { t } = useTranslation();

  const pinnedTabs = useMemo(() => normalizePinnedTabs(rawPinnedTabs), [rawPinnedTabs]);
  const shellMode = useMemo(
    () =>
      resolveNavigationShellMode({
        fold,
        height,
        insetLeft: insets.left,
        insetRight: insets.right,
        insetTop: insets.top,
        width,
        windowClass,
      }),
    [fold, height, insets.left, insets.right, insets.top, width, windowClass],
  );

  const activeDestination = useMemo(() => resolveNavDestination(pathname), [pathname]);
  const isAtRoot = useMemo(() => isRootNavPathname(pathname), [pathname]);
  const activeDockTab = useMemo(
    () => resolveActiveDockTab(activeDestination, pinnedTabs),
    [activeDestination, pinnedTabs],
  );

  const [hideDockCount, setHideDockCount] = useState(0);
  const [lockTabBarMinimizeCount, setLockTabBarMinimizeCount] = useState(0);
  const [hasLocalEdgeBack, setHasLocalEdgeBack] = useState(false);
  const localBackHandlersRef = useRef<{ id: number; handler: () => void }[]>([]);
  const nextLocalBackIdRef = useRef(0);
  const tabBarInlineMetrics = useSharedValue<TabBarInlineMetrics>(DEFAULT_TAB_BAR_INLINE_METRICS);
  const platform = Platform?.OS ?? 'ios';
  const [restingDockHeight, setRestingDockHeight] = useState(
    usesNativeCompactTabBar(platform)
      ? DEFAULT_IOS_NATIVE_TAB_BAR_HEIGHT
      : DEFAULT_FLOATING_DOCK_ROW_HEIGHT,
  );
  const [columnWidths, setColumnWidths] = useState<{ files: number; sidebar: number }>({
    files: 0,
    sidebar: 0,
  });
  const [isFileListCollapsed, setFileListCollapsed] = useState(false);
  const [storedPopover, setStoredPopover] = useState<{
    pinnedTabs: readonly NavigationPinTabId[];
    popover: NavPinPopoverState;
  } | null>(null);
  const [dragState, setDragState] = useState<NavDragState | null>(null);

  const dragPositionX = useSharedValue(0);
  const dragPositionY = useSharedValue(0);
  const dragPosition = useMemo(
    () => ({ x: dragPositionX, y: dragPositionY }),
    [dragPositionX, dragPositionY],
  );

  const dragOrientation = shellMode === 'vertical-rail' ? 'vertical' : 'horizontal';
  const dragDockRect = useSharedValue<DockRect | null>(null);
  const dragLayout = useSharedValue<NavDragLayout>({
    pinnedCount: pinnedTabs.length,
    orientation: dragOrientation,
    removableTabs: [],
  });

  useLayoutEffect(() => {
    dragLayout.set({
      pinnedCount: pinnedTabs.length,
      orientation: dragOrientation,
      removableTabs: pinnedTabs.filter((id) => canUnpinTab(pinnedTabs, id)),
    });
  }, [dragLayout, dragOrientation, pinnedTabs]);

  const mainNavigatorRef = useRef<MainNavigatorHandler | null>(null);
  const dragStateRef = useRef<NavDragState | null>(null);
  const pinnedTabsRef = useRef(pinnedTabs);
  const pathnameRef = useRef(pathname);
  const setRawPinnedTabsRef = useRef(setRawPinnedTabs);
  const routerRef = useRef(router);
  const toastRef = useRef(toast);
  const tRef = useRef(t);

  useLayoutEffect(() => {
    pinnedTabsRef.current = pinnedTabs;
    pathnameRef.current = pathname;
    setRawPinnedTabsRef.current = setRawPinnedTabs;
    routerRef.current = router;
    toastRef.current = toast;
    tRef.current = t;
  });

  const isOnboardingBlocking = useFirstUseAdmission() !== 'admitted';
  const isDockVisible =
    !isOnboardingBlocking && shellMode === 'compact-dock' && isAtRoot && hideDockCount === 0;
  const isTabBarMinimizeLocked = lockTabBarMinimizeCount > 0;
  const isVerticalRailVisible =
    !isOnboardingBlocking && shellMode === 'vertical-rail' && isAtRoot && hideDockCount === 0;
  const restingDockClearance =
    shellMode === 'compact-dock'
      ? resolveFloatingDockClearance(
          restingDockHeight,
          insets.bottom,
          platform,
          isLiquidGlassAvailable,
        )
      : 0;
  const dockClearance = isAtRoot && !isOnboardingBlocking ? restingDockClearance : 0;

  useEffect(() => {
    if ((!isAtRoot || shellMode === 'wide-rail') && dragStateRef.current) {
      dragStateRef.current = null;
      setDragState(null);
    }
  }, [isAtRoot, shellMode]);

  useEffect(() => {
    if (!dragState) return;
    const subscription = Keyboard.addListener('keyboardDidShow', () => {
      if (dragStateRef.current) {
        dragStateRef.current = null;
        setDragState(null);
      }
    });
    return () => subscription.remove();
  }, [dragState]);

  const middleColumnWidth =
    shellMode !== 'wide-rail'
      ? 0
      : activeDestination === 'files'
        ? columnWidths.files
        : activeDestination === 'chat' || activeDestination === 'settings'
          ? columnWidths.sidebar
          : 0;

  useEffect(() => {
    tabBarInlineMetrics.set(DEFAULT_TAB_BAR_INLINE_METRICS);
  }, [activeDockTab, isDockVisible, shellMode, tabBarInlineMetrics]);

  const registerHideDock = useCallback(() => {
    setHideDockCount((count) => count + 1);
    return () => {
      setHideDockCount((count) => Math.max(0, count - 1));
    };
  }, []);

  const registerLockTabBarMinimize = useCallback(() => {
    setLockTabBarMinimizeCount((count) => count + 1);
    return () => {
      setLockTabBarMinimizeCount((count) => Math.max(0, count - 1));
    };
  }, []);

  const registerLocalBackHandler = useCallback((handler: () => void) => {
    const id = ++nextLocalBackIdRef.current;
    localBackHandlersRef.current.push({ id, handler });
    setHasLocalEdgeBack(true);
    return () => {
      localBackHandlersRef.current = localBackHandlersRef.current.filter(
        (entry) => entry.id !== id,
      );
      setHasLocalEdgeBack(localBackHandlersRef.current.length > 0);
    };
  }, []);

  const invokeLocalBackHandler = useCallback((): boolean => {
    const entry = localBackHandlersRef.current.at(-1);
    if (!entry) return false;
    entry.handler();
    return true;
  }, []);

  const reportTabBarInlineMetrics = useCallback(
    (metrics: TabBarInlineMetrics) => {
      tabBarInlineMetrics.set(metrics);
    },
    [tabBarInlineMetrics],
  );

  const reportDockHeight = useCallback((nextHeight: number) => {
    if (nextHeight <= 0) return;
    setRestingDockHeight((prev) =>
      Math.abs(prev - nextHeight) < 1 ? prev : Math.round(nextHeight),
    );
  }, []);

  const reportMiddleColumnWidth = useCallback((source: MiddleColumnSource, nextWidth: number) => {
    const normalized = Math.max(0, Math.round(nextWidth));
    setColumnWidths((prev) =>
      prev[source] === normalized ? prev : { ...prev, [source]: normalized },
    );
  }, []);

  const registerDockRect = useCallback(
    (rect: DockRect | null) => {
      dragDockRect.set(rect);
    },
    [dragDockRect],
  );

  const registerMainNavigator = useCallback((handler: MainNavigatorHandler | null) => {
    mainNavigatorRef.current = handler;
  }, []);

  const toggleFileListCollapsed = useCallback(() => {
    setFileListCollapsed((prev) => !prev);
  }, []);

  const openPinPopover = useCallback((next: NavPinPopoverState) => {
    if (next.source === 'dock' && !hasDockPopoverActions(pinnedTabsRef.current, next.id)) {
      setStoredPopover(null);
      return;
    }
    haptics.light();
    setStoredPopover({ pinnedTabs: pinnedTabsRef.current, popover: next });
  }, []);

  const closePinPopover = useCallback(() => {
    setStoredPopover(null);
  }, []);

  const pinTabToDock = useCallback((id: NavigationPinTabId, insertIndex?: number): boolean => {
    const currentPinned = pinnedTabsRef.current;
    if (currentPinned.includes(id)) return false;
    if (!canPinTab(currentPinned, id)) {
      haptics.warning();
      toastRef.current.show({ label: tRef.current('navigation.dockFullToast') });
      return false;
    }
    const next = pinTab(currentPinned, id, insertIndex);
    void setRawPinnedTabsRef.current(next);
    haptics.medium();
    return true;
  }, []);

  const unpinTabFromDock = useCallback((id: NavigationPinTabId): boolean => {
    const currentPinned = pinnedTabsRef.current;
    if (!canUnpinTab(currentPinned, id)) {
      haptics.warning();
      toastRef.current.show({ label: tRef.current('navigation.coreTabCannotUnpin') });
      return false;
    }
    const next = unpinTab(currentPinned, id);
    void setRawPinnedTabsRef.current(next);
    haptics.light();
    return true;
  }, []);

  const reorderMiddleTab = useCallback((id: NavigationPinTabId, targetIndex: number) => {
    const currentPinned = pinnedTabsRef.current;
    const next = reorderPinnedTab(currentPinned, id, targetIndex);
    if (
      next.length === currentPinned.length &&
      next.every((item, index) => item === currentPinned[index])
    ) {
      return;
    }
    void setRawPinnedTabsRef.current(next);
    haptics.selection();
  }, []);

  const activateDrag = useCallback(
    (id: NavigationPinTabId, source: 'dock' | 'more', metrics: NavDragMetrics) => {
      setStoredPopover(null);
      haptics.medium();
      const next = { id, source, ...metrics };
      dragStateRef.current = next;
      setDragState(next);
    },
    [],
  );

  const updateDragMetrics = useCallback((metrics: NavDragMetrics) => {
    const current = dragStateRef.current;
    if (!current || sameDragMetrics(current, metrics)) return;

    if ((!current.overDock && metrics.overDock) || (!current.draggingOut && metrics.draggingOut)) {
      haptics.light();
    } else if (metrics.overDock && current.insertIndex !== metrics.insertIndex) {
      haptics.selection();
    }

    const next = { ...current, ...metrics };
    dragStateRef.current = next;
    setDragState(next);
  }, []);

  const endDrag = useCallback(() => {
    const current = dragStateRef.current;
    dragStateRef.current = null;
    setDragState(null);
    if (!current) return;

    if (current.source === 'more' && current.overDock) {
      pinTabToDock(current.id, current.insertIndex);
      return;
    }

    if (current.source === 'dock') {
      if (current.draggingOut) {
        unpinTabFromDock(current.id);
        return;
      }
      if (current.overDock) {
        reorderMiddleTab(current.id, current.insertIndex);
      }
    }
  }, [pinTabToDock, reorderMiddleTab, unpinTabFromDock]);

  const navigateToDestination = useCallback(
    (id: NavDestinationId, options?: NavigationNavigateOptions) => {
      setStoredPopover(null);
      const href = getNavHref(id) as Href;
      const currentRouter = routerRef.current;

      if (options?.push) {
        currentRouter.push(href);
        return;
      }
      if (mainNavigatorRef.current?.(id, currentRouter, href)) {
        return;
      }
      if (id === 'settings') {
        if (pathnameRef.current.startsWith('/settings/')) currentRouter.dismissTo(href);
        else if (pathnameRef.current !== '/settings') currentRouter.push(href);
        return;
      }
      if (resolveNavDestination(pathnameRef.current) === 'settings') {
        currentRouter.dismissTo(href);
        return;
      }
      if (id === 'chat') {
        currentRouter.navigate('/');
        return;
      }
      if (pathnameRef.current === '/') {
        currentRouter.push(href);
        return;
      }
      currentRouter.replace(href);
    },
    [],
  );

  const getBackFallbackHref = useCallback(
    (): Href => (isUnpinnedModuleRoot(pathnameRef.current, pinnedTabsRef.current) ? '/more' : '/'),
    [],
  );

  const isCompactDrawerLeading = resolveCompactLeadingAction(pathname, pinnedTabs) === 'drawer';
  const isSettingsRoute = pathname === '/settings' || pathname.startsWith('/settings/');
  const isDrawerOverlayEligible =
    isCompactDrawerLeading || isSettingsRoute || pathname === '/search';
  const isShellNavVisible = isDockVisible || isVerticalRailVisible;

  const layoutValue = useMemo<NavigationShellLayoutState>(
    () => ({
      isCompactDrawerLeading,
      isDrawerOverlayEligible,
      isFileListCollapsed,
      isOnboardingBlocking,
      isSettingsRoute,
      middleColumnWidth,
      pinnedTabs,
      restingDockClearance,
      restingDockHeight,
      shellMode,
    }),
    [
      isCompactDrawerLeading,
      isDrawerOverlayEligible,
      isFileListCollapsed,
      isOnboardingBlocking,
      isSettingsRoute,
      middleColumnWidth,
      pinnedTabs,
      restingDockClearance,
      restingDockHeight,
      shellMode,
    ],
  );

  const visibilityValue = useMemo<NavigationShellVisibilityState>(
    () => ({ dockClearance, isDockVisible, isShellNavVisible, isVerticalRailVisible }),
    [dockClearance, isDockVisible, isShellNavVisible, isVerticalRailVisible],
  );

  const stateValue = useMemo<NavigationShellState>(
    () => ({
      ...layoutValue,
      ...visibilityValue,
      activeDestination,
      activeDockTab,
      isAtRoot,
    }),
    [activeDestination, activeDockTab, isAtRoot, layoutValue, visibilityValue],
  );

  const actionsValue = useMemo<NavigationShellActions>(
    () => ({
      closePinPopover,
      endDrag,
      getBackFallbackHref,
      invokeLocalBackHandler,
      navigateToDestination,
      openPinPopover,
      pinTabToDock,
      registerDockRect,
      registerHideDock,
      registerLocalBackHandler,
      registerLockTabBarMinimize,
      registerMainNavigator,
      reorderMiddleTab,
      reportDockHeight,
      reportMiddleColumnWidth,
      reportTabBarInlineMetrics,
      setFileListCollapsed,
      toggleFileListCollapsed,
      unpinTabFromDock,
    }),
    [
      closePinPopover,
      endDrag,
      getBackFallbackHref,
      invokeLocalBackHandler,
      navigateToDestination,
      openPinPopover,
      pinTabToDock,
      registerDockRect,
      registerHideDock,
      registerLocalBackHandler,
      registerLockTabBarMinimize,
      registerMainNavigator,
      reorderMiddleTab,
      reportDockHeight,
      reportMiddleColumnWidth,
      reportTabBarInlineMetrics,
      toggleFileListCollapsed,
      unpinTabFromDock,
    ],
  );

  const popover = useMemo(() => {
    if (!storedPopover || !isAtRoot || shellMode === 'wide-rail') return null;
    if (
      storedPopover.popover.source === 'dock' &&
      (storedPopover.pinnedTabs !== pinnedTabs ||
        !hasDockPopoverActions(pinnedTabs, storedPopover.popover.id))
    ) {
      return null;
    }
    return storedPopover.popover;
  }, [isAtRoot, pinnedTabs, shellMode, storedPopover]);

  const interactionValue = useMemo<NavigationShellInteraction>(
    () => ({
      dragPosition,
      dragState,
      popover,
    }),
    [dragPosition, dragState, popover],
  );

  const dragController = useMemo(
    () => ({ activateDrag, dragDockRect, dragLayout, dragPosition, updateDragMetrics }),
    [activateDrag, dragDockRect, dragLayout, dragPosition, updateDragMetrics],
  );

  return (
    <NavigationShellActionsContext value={actionsValue}>
      <NavigationShellLayoutContext value={layoutValue}>
        <NavigationShellVisibilityContext value={visibilityValue}>
          <NavigationShellContext value={stateValue}>
            <NavigationShellDragContext value={dragController}>
              <NavigationShellInteractionContext value={interactionValue}>
                <NavigationShellTabBarInlineContext value={tabBarInlineMetrics}>
                  <NavigationShellTabBarMinimizeContext value={isTabBarMinimizeLocked}>
                    <NavigationShellLocalBackContext value={hasLocalEdgeBack}>
                      {children}
                    </NavigationShellLocalBackContext>
                  </NavigationShellTabBarMinimizeContext>
                </NavigationShellTabBarInlineContext>
              </NavigationShellInteractionContext>
            </NavigationShellDragContext>
          </NavigationShellContext>
        </NavigationShellVisibilityContext>
      </NavigationShellLayoutContext>
    </NavigationShellActionsContext>
  );
}
