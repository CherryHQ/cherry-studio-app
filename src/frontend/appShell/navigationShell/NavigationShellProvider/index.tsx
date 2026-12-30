import {
  NavigationDock,
  sameDockDragMetrics,
  useNavigationDockLayout,
} from '@cherrystudio/ui/components';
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
import { Keyboard } from 'react-native';

import { useFoldRegionLayout, useWindowClass } from '@/frontend/appShell/layout';
import { useFirstUseAdmission } from '@/frontend/appShell/navigation';
import { useOptionalBackendModule } from '@/frontend/data';
import { usePreference } from '@/frontend/data/hooks/usePreference';
import { useI18n } from '@/frontend/i18n';
import {
  parseMiniAppDockTabId,
  type NavigationDockPinId,
} from '@/shared/data/preference/preferenceSchema';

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
} from '../dockTabs';
import {
  type MainNavigatorHandler,
  type MiddleColumnSource,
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
  NavigationShellRouteContext,
  type NavigationShellRouteState,
  type NavigationShellState,
  NavigationShellVisibilityContext,
  type NavigationShellVisibilityState,
  type NavPinPopoverState,
} from '../state';

export function NavigationShellProvider({ children }: PropsWithChildren) {
  const [rawPinnedTabs, setRawPinnedTabs] = usePreference('ui.navigation.pinned_tabs');
  const miniApps = useOptionalBackendModule('miniApps');
  const pathname = usePathname();
  const router = useRouter();
  const windowClass = useWindowClass();
  const fold = useFoldRegionLayout('window')?.fold ?? null;
  const { toast } = useToast();
  const { t } = useI18n();

  const pinnedTabs = useMemo(() => normalizePinnedTabs(rawPinnedTabs), [rawPinnedTabs]);
  const activeDestination = useMemo(() => resolveNavDestination(pathname), [pathname]);
  const isAtRoot = useMemo(() => isRootNavPathname(pathname), [pathname]);
  const activeDockTab = useMemo(
    () => resolveActiveDockTab(activeDestination, pinnedTabs),
    [activeDestination, pinnedTabs],
  );

  const [hideDockCount, setHideDockCount] = useState(0);
  const [hasLocalEdgeBack, setHasLocalEdgeBack] = useState(false);
  const localBackHandlersRef = useRef<{ id: number; handler: () => void }[]>([]);
  const nextLocalBackIdRef = useRef(0);
  const [isFileListCollapsed, setFileListCollapsed] = useState(false);
  const [storedPopover, setStoredPopover] = useState<{
    pinnedTabs: readonly NavigationDockPinId[];
    popover: NavPinPopoverState;
  } | null>(null);
  const [dragState, setDragState] = useState<NavDragState | null>(null);

  const columnKey: MiddleColumnSource | undefined =
    activeDestination === 'files'
      ? 'files'
      : activeDestination === 'chat' || activeDestination === 'settings'
        ? 'sidebar'
        : undefined;
  const {
    shellMode,
    dragDockRect,
    dragLayout,
    dragPosition,
    registerDockRect,
    middleColumnWidth,
    reportMiddleColumnWidth,
    restingDockClearance,
    restingDockHeight,
    reportDockHeight,
  } = useNavigationDockLayout({ fold, windowClass, pinnedTabs, canUnpin: canUnpinTab, columnKey });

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
  const isVerticalRailVisible =
    !isOnboardingBlocking && shellMode === 'vertical-rail' && isAtRoot && hideDockCount === 0;
  const dockClearance = isAtRoot && !isOnboardingBlocking ? restingDockClearance : 0;

  useEffect(() => {
    if ((!isAtRoot || shellMode === 'wide-rail') && dragStateRef.current) {
      dragStateRef.current = null;
      setDragState(null);
    }
  }, [isAtRoot, shellMode]);

  const hasPinnedMiniApp = pinnedTabs.some((id) => parseMiniAppDockTabId(id) !== null);
  useEffect(() => {
    if (!miniApps || !hasPinnedMiniApp) return;
    let cancelled = false;
    const reconcile = () => {
      void miniApps.list().then(
        (items) => {
          if (cancelled) return;
          const installedIds = new Set(items.map((item) => item.id));
          const current = pinnedTabsRef.current;
          const next = current.filter((tabId) => {
            const appId = parseMiniAppDockTabId(tabId);
            return appId === null || installedIds.has(appId);
          });
          if (next.length !== current.length) {
            void setRawPinnedTabsRef.current(next);
          }
        },
        () => {
          /* Non-fatal: keep existing dock pins when the MiniApp store cannot be read. */
        },
      );
    };
    reconcile();
    const unsubscribe = miniApps.subscribe(reconcile);
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [hasPinnedMiniApp, miniApps]);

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

  const registerHideDock = useCallback(() => {
    setHideDockCount((count) => count + 1);
    return () => {
      setHideDockCount((count) => Math.max(0, count - 1));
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

  const pinTabToDock = useCallback((id: NavigationDockPinId, insertIndex?: number): boolean => {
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

  const unpinTabFromDock = useCallback((id: NavigationDockPinId): boolean => {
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

  const reorderMiddleTab = useCallback((id: NavigationDockPinId, targetIndex: number) => {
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
    (id: NavigationDockPinId, source: 'dock' | 'more', metrics: NavDragMetrics) => {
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
    if (!current || sameDockDragMetrics(current, metrics)) return;

    if ((!current.overDock && metrics.overDock) || (!current.draggingOut && metrics.draggingOut)) {
      haptics.light();
    } else if (metrics.overDock && current.insertIndex !== metrics.insertIndex) {
      haptics.selection();
    }

    const next = { ...current, ...metrics };
    dragStateRef.current = next;
    setDragState(next);
  }, []);

  const endDrag = useCallback(
    (commit: boolean) => {
      const current = dragStateRef.current;
      dragStateRef.current = null;
      setDragState(null);
      if (!current || !commit) return;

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
    },
    [pinTabToDock, reorderMiddleTab, unpinTabFromDock],
  );

  const navigateToDestination = useCallback(
    (id: NavDestinationId, options?: NavigationNavigateOptions) => {
      setStoredPopover(null);
      const href = getNavHref(id) as Href;
      const currentRouter = routerRef.current;

      if (options?.push) {
        currentRouter.push(href);
        return;
      }
      if (parseMiniAppDockTabId(id)) {
        if (resolveNavDestination(pathnameRef.current) === 'settings') {
          currentRouter.dismissTo(href);
        } else {
          currentRouter.navigate(href);
        }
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
      isFileListCollapsed,
      isOnboardingBlocking,
      middleColumnWidth,
      pinnedTabs,
      restingDockClearance,
      restingDockHeight,
      shellMode,
    }),
    [
      isFileListCollapsed,
      isOnboardingBlocking,
      middleColumnWidth,
      pinnedTabs,
      restingDockClearance,
      restingDockHeight,
      shellMode,
    ],
  );

  const routeValue = useMemo<NavigationShellRouteState>(
    () => ({
      isCompactDrawerLeading,
      isDrawerOverlayEligible,
      isSettingsRoute,
    }),
    [isCompactDrawerLeading, isDrawerOverlayEligible, isSettingsRoute],
  );

  const visibilityValue = useMemo<NavigationShellVisibilityState>(
    () => ({ dockClearance, isDockVisible, isShellNavVisible, isVerticalRailVisible }),
    [dockClearance, isDockVisible, isShellNavVisible, isVerticalRailVisible],
  );

  const stateValue = useMemo<NavigationShellState>(
    () => ({
      ...layoutValue,
      ...routeValue,
      ...visibilityValue,
      activeDestination,
      activeDockTab,
      isAtRoot,
    }),
    [activeDestination, activeDockTab, isAtRoot, layoutValue, routeValue, visibilityValue],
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
      registerMainNavigator,
      reorderMiddleTab,
      reportDockHeight,
      reportMiddleColumnWidth,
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
      registerMainNavigator,
      reorderMiddleTab,
      reportDockHeight,
      reportMiddleColumnWidth,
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
        <NavigationShellRouteContext value={routeValue}>
          <NavigationShellVisibilityContext value={visibilityValue}>
            <NavigationShellContext value={stateValue}>
              <NavigationShellDragContext value={dragController}>
                <NavigationShellInteractionContext value={interactionValue}>
                  <NavigationShellLocalBackContext value={hasLocalEdgeBack}>
                    <NavigationDock.ReadingProvider
                      enabled={
                        isDockVisible && activeDestination === 'chat' && !dragState && !popover
                      }
                      expandLabel={t('navigation.showMenu')}
                    >
                      {children}
                    </NavigationDock.ReadingProvider>
                  </NavigationShellLocalBackContext>
                </NavigationShellInteractionContext>
              </NavigationShellDragContext>
            </NavigationShellContext>
          </NavigationShellVisibilityContext>
        </NavigationShellRouteContext>
      </NavigationShellLayoutContext>
    </NavigationShellActionsContext>
  );
}
