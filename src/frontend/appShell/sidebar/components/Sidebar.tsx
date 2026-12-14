import { ContentStack } from '@cherrystudio/ui/layout';
import { duration, easing } from '@cherrystudio/ui/motion';
import { useLiveReducedMotion } from '@cherrystudio/ui/motion-preferences';
import { type Href, useGlobalSearchParams, useRouter, useSegments } from 'expo-router';
import type { DrawerContentComponentProps } from 'expo-router/drawer';
import { type NavigationState, StackActions, TabActions } from 'expo-router/react-navigation';
import {
  type ComponentType,
  type RefObject,
  startTransition,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { Keyboard, StyleSheet, View } from 'react-native';
import Animated, {
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { useUniwind } from 'uniwind';

import { useCanDockSidebar } from '@/frontend/appShell/layout';
import {
  createNewConversationHref,
  useChatSource,
  useConversationTarget,
} from '@/frontend/appShell/navigation/chat';
import { useOptionalNavigationShellActions } from '@/frontend/appShell/navigationShell/state';
import type { AppSearchPanelProps } from '@/frontend/appShell/search';
import { useStartupCoverVisible } from '@/frontend/appShell/startup';
import { useCommittedCallback } from '@/frontend/hooks/useCommittedCallback';
import { useThemeColor } from '@/frontend/hooks/useThemeColor';
import { appSidebar } from '@/frontend/utils/constants';

import { type SidebarActions, SidebarActionsContext } from '../context';
import type { SessionSearchResult } from '../hooks/sessionSearch';
import { useCloseDrawerForNavigation } from '../hooks/useCloseDrawerForNavigation';
import {
  sessionSearchResultHref,
  useSessionSearch,
  useSessionSearchRequest,
} from '../hooks/useSessionSearch';
import { OverlaySidebarPresenceProvider, useSidebarPresence } from '../hooks/useSidebarPresence';
import { useSidebarColumn } from '../SidebarColumn';
import { SidebarSelectionProvider } from '../SidebarSelectionProvider';
import { getSidebarSurface } from '../sidebarSurface';
import { SidebarBody } from './SidebarBody';
import { SidebarFooter } from './SidebarFooter';
import { SidebarHeader } from './SidebarHeader';

type SidebarNavigation = DrawerContentComponentProps['navigation'];

type SidebarProps = {
  /** Renders conversation search in the column of a wide window; supplied by the route layer. */
  searchPanel?: ComponentType<AppSearchPanelProps<SessionSearchResult>>;
};

/**
 * The stack of pages beside the sidebar: the chat at its root and destinations above it. A wide
 * window can reach the sidebar from any of them, so actions read it when they run.
 */
function getContentStack(navigation: SidebarNavigation) {
  const route = navigation.getState().routes.find((candidate) => candidate.name === '(main)');
  return route?.state as NavigationState | undefined;
}

const SIDEBAR_WARMUP_DELAY_MS = 250;

/** The overlay uses the Drawer navigator for its native animation and close lifecycle. */
export function Sidebar({
  navigation,
  searchPanel,
}: SidebarProps & { navigation: SidebarNavigation }) {
  const canDock = useCanDockSidebar();
  const { cancelPending, waitForClose } = useCloseDrawerForNavigation(navigation, canDock);
  useEffect(() => {
    if (canDock) navigation.closeDrawer();
  }, [canDock, navigation]);

  if (canDock) return null;
  return (
    <OverlaySidebarPresenceProvider>
      <DeferredOverlaySidebar
        navigation={navigation}
        cancelPending={cancelPending}
        waitForClose={waitForClose}
        searchPanel={searchPanel}
      />
    </OverlaySidebarPresenceProvider>
  );
}

function DeferredOverlaySidebar({
  cancelPending,
  navigation,
  searchPanel,
  waitForClose,
}: SidebarProps & {
  cancelPending: () => void;
  navigation: SidebarNavigation;
  waitForClose: SidebarActions['prepareExternalNavigation'];
}) {
  const presence = useSidebarPresence();
  const coverVisible = useStartupCoverVisible();
  const [mounted, setMounted] = useState(() => presence !== 'closed' || !coverVisible);

  if (presence !== 'closed' && !mounted) {
    setMounted(true);
  }

  useEffect(() => {
    if (mounted || coverVisible) return;
    const timer = setTimeout(() => {
      startTransition(() => setMounted(true));
    }, SIDEBAR_WARMUP_DELAY_MS);
    return () => clearTimeout(timer);
  }, [coverVisible, mounted]);

  if (!mounted) {
    return <ContentStack size="fill" />;
  }

  return (
    <SidebarContent
      drawer={navigation}
      cancelPending={cancelPending}
      waitForClose={waitForClose}
      searchPanel={searchPanel}
    />
  );
}

const cancelNothing = () => {};
const readyForNavigation = (signal: AbortSignal) => Promise.resolve(!signal.aborted);

/** The permanent column sits beside both stack cards, including Settings. */
export function DockedSidebar({ searchPanel }: SidebarProps) {
  const { column } = useSidebarColumn();
  const isVisible = column.kind === 'permanent';
  const [mounted, setMounted] = useState(isVisible);
  if (isVisible && !mounted) {
    setMounted(true);
  }
  const { theme } = useUniwind();
  const [backgroundColor, borderColor] = useThemeColor([
    getSidebarSurface(theme).token,
    'sidebar-border',
  ]);
  return (
    <View
      className="shrink-0 overflow-hidden"
      pointerEvents={isVisible ? 'auto' : 'none'}
      style={{
        backgroundColor,
        borderEndColor: borderColor,
        borderEndWidth: isVisible ? StyleSheet.hairlineWidth : 0,
        width: isVisible ? column.width : 0,
      }}
    >
      {mounted ? (
        <SidebarContent
          cancelPending={cancelNothing}
          waitForClose={readyForNavigation}
          searchPanel={searchPanel}
        />
      ) : null}
    </View>
  );
}

function SidebarContent({
  cancelPending,
  drawer,
  searchPanel: SearchPanel,
  waitForClose,
}: SidebarProps & {
  cancelPending: () => void;
  drawer?: SidebarNavigation;
  waitForClose: SidebarActions['prepareExternalNavigation'];
}) {
  const [dockHeight, setDockHeight] = useState<number>(appSidebar.dockHeight);
  const [isRouteCovered, setIsRouteCovered] = useState(false);
  const routeRef = useRef<SidebarRoute | null>(null);
  const settingsOrigin = useRef<SettingsOrigin | null>(null);
  const { source, remoteTarget, viewMode } = useChatSource();
  const searchRequest = useSessionSearchRequest();
  const canDock = useCanDockSidebar();
  const { column, setContent } = useSidebarColumn();
  const navigateToDestination = useOptionalNavigationShellActions()?.navigateToDestination;
  const { theme } = useUniwind();
  const surfaceColor = useThemeColor(getSidebarSurface(theme).token);

  const isOverlay = column.kind === 'overlay';

  // Conversation actions assume the chat is on screen. Beside a wide window's page, return to the
  // chat first; pages above it are dismissed, as their own back steps would.
  const returnToChat = useCallback(() => {
    const isOnSettings = routeRef.current?.isOnSettings;
    cancelPending();
    if (!drawer || isOnSettings) {
      if (isOnSettings) drawer?.closeDrawer();
      navigateToDestination?.('chat');
      return;
    }
    const stack = getContentStack(drawer);
    const tabsRoute = stack?.routes?.find((route) => route.name === '(tabs)');
    const tabsState = tabsRoute?.state as NavigationState | undefined;
    const isNonChatTabActive =
      Boolean(tabsState?.routes?.length) && tabsState?.routes[tabsState.index]?.name !== '(chat)';

    if (isNonChatTabActive && navigateToDestination) {
      navigateToDestination('chat');
      return;
    }
    if (stack && stack.index > 0)
      drawer.dispatch({ ...StackActions.popToTop(), target: stack.key });
    if (isNonChatTabActive && tabsState?.key) {
      drawer.dispatch({ ...TabActions.replace('(chat)'), target: tabsState.key });
    }
  }, [cancelPending, drawer, navigateToDestination]);

  // From the chat a destination opens above it; from another destination it takes that one's place,
  // so moving between sidebar entries never builds a back history.
  const openScheduledTasks = useCallback(() => {
    const route = routeRef.current;
    if (!route?.connectionId) return;
    const { connectionId, page, params, isOnSettings, router } = route;
    cancelPending();
    drawer?.closeDrawer();
    const pathname = '/scheduled-tasks/[connectionId]';
    if (page === pathname && params.connectionId === connectionId) return;
    const href: Href = { pathname, params: { connectionId } };
    const stack = drawer && getContentStack(drawer);
    if (isOnSettings) router.dismissTo(href);
    else if (stack && stack.index > 0) router.replace(href);
    else router.push(href);
  }, [cancelPending, drawer]);

  const openSettings = useCallback(() => {
    const route = routeRef.current;
    if (!route) return;
    const { page, isOnSettings, getPageIdentity, isOverlay, router } = route;
    cancelPending();
    if (page === '/settings') return;
    if (isOnSettings) {
      router.dismissTo('/settings');
      return;
    }
    if (drawer && isOverlay)
      settingsOrigin.current = { identity: getPageIdentity(), covered: false };
    router.push('/settings');
  }, [cancelPending, drawer]);

  const openSettingsSubpage = useCallback(
    (target: '/settings/profile' | '/settings/usage') => {
      const route = routeRef.current;
      if (!route) return;
      const { page, isOnSettings, getPageIdentity, isOverlay, router } = route;
      cancelPending();
      if (page === target) return;
      if (isOnSettings) {
        if (page === '/settings') {
          router.push(target);
        } else {
          router.replace(target);
        }
        return;
      }
      if (drawer && isOverlay)
        settingsOrigin.current = { identity: getPageIdentity(), covered: false };
      router.push(target);
    },
    [cancelPending, drawer],
  );

  const openSearchResult = useCallback(
    (result: SessionSearchResult) => {
      const route = routeRef.current;
      if (!route) return;
      const { isOnSettings, router, source } = route;
      Keyboard.dismiss();
      const href = sessionSearchResultHref(result);
      if (isOnSettings) {
        router.dismissTo(href);
      } else {
        returnToChat();
        if (source === 'team') router.replace(href);
        else router.navigate(href);
      }
    },
    [returnToChat],
  );
  const closeDrawerForSearchResult = useCallback(() => drawer?.closeDrawer(), [drawer]);
  const openSessionSearch = useSessionSearch(
    searchRequest,
    openSearchResult,
    closeDrawerForSearchResult,
  );

  const closeDrawer = useCallback(() => {
    drawer?.closeDrawer();
    returnToChat();
  }, [drawer, returnToChat]);

  const navigateToSession = useCallback<SidebarActions['navigateToSession']>(
    (href, event, options) => {
      const route = routeRef.current;
      if (!route) return;
      const { isOverlay, router } = route;
      if (isOverlay) {
        event?.preventDefault?.();
        drawer?.closeDrawer();
        startTransition(() => {
          returnToChat();
          if (options?.replace) router.replace(href);
          else router.navigate(href);
        });
      } else {
        closeDrawer();
      }
    },
    [closeDrawer, drawer, returnToChat],
  );

  const startNewConversation = useCallback<SidebarActions['startNewConversation']>(
    (target) => {
      const route = routeRef.current;
      if (!route) return;
      const { isOnSettings, isOverlay, router, source } = route;
      const href = createNewConversationHref(target);
      const replace = (source === 'team') !== (target.source.kind === 'team');
      Keyboard.dismiss();
      if (isOnSettings) {
        cancelPending();
        drawer?.closeDrawer();
        router.dismissTo(href);
        return;
      }
      if (isOverlay) {
        drawer?.closeDrawer();
        startTransition(() => {
          returnToChat();
          if (replace) router.replace(href);
          else router.navigate(href);
        });
        return;
      }
      returnToChat();
      if (replace) router.replace(href);
      else router.navigate(href);
    },
    [cancelPending, drawer, returnToChat],
  );

  const openSearch = useCommittedCallback(() => {
    cancelPending();
    // A wide window searches in the column, beside the chat its results open.
    if (canDock && SearchPanel) {
      drawer?.closeDrawer();
      setContent('search');
    } else openSessionSearch();
  });

  const prepareAccountNavigation = useCallback(() => {
    cancelPending();
    if (isOverlay) drawer?.closeDrawer();
  }, [cancelPending, drawer, isOverlay]);

  const actions = useMemo<SidebarActions>(
    () => ({
      closeDrawer,
      navigateToSession,
      startNewConversation,
      prepareAccountNavigation,
      prepareExternalNavigation: waitForClose,
      returnToChat,
      openSearch: source !== 'remote' ? openSearch : undefined,
      openScheduledTasks,
      openSettings,
      openSettingsSubpage,
    }),
    [
      closeDrawer,
      navigateToSession,
      startNewConversation,
      openScheduledTasks,
      openSearch,
      openSettings,
      openSettingsSubpage,
      prepareAccountNavigation,
      returnToChat,
      source,
      waitForClose,
    ],
  );

  const closeSearch = useCallback(() => {
    Keyboard.dismiss();
    setContent('sidebar');
  }, [setContent]);
  const foldGap = column.kind === 'permanent' ? column.foldGap : 0;
  const isColumnHidden = !isOverlay && column.kind !== 'permanent';
  const isSearching = Boolean(
    SearchPanel && column.kind === 'permanent' && column.content === 'search',
  );
  const activeSearchWidth = isSearching && column.kind === 'permanent' ? column.width : undefined;
  const [closingSearchWidth, setClosingSearchWidth] = useState<number | undefined>(
    activeSearchWidth,
  );
  if (activeSearchWidth !== undefined && closingSearchWidth !== activeSearchWidth) {
    setClosingSearchWidth(activeSearchWidth);
  }
  const [isSearchVisible, setIsSearchVisible] = useState(isSearching);
  const reducedMotion = useLiveReducedMotion();
  const searchOpacity = useSharedValue(reducedMotion && isSearching ? 1 : 0);
  const searchOverlayStyle = useAnimatedStyle(() => ({ opacity: searchOpacity.get() }));

  // Keep the panel mounted for the fade only while it is still supplied and motion is enabled.
  if (isSearchVisible !== isSearching && (isSearching || !SearchPanel || reducedMotion)) {
    setIsSearchVisible(isSearching);
  }

  useLayoutEffect(() => {
    if (reducedMotion || !isSearchVisible) {
      searchOpacity.set(isSearching ? 1 : 0);
      return;
    }
    if (isSearching) {
      searchOpacity.set(
        withTiming(1, {
          duration: duration.fast,
          easing: easing.settle,
          reduceMotion: ReduceMotion.Never,
        }),
      );
      return;
    }

    let current = true;
    const finishClose = () => {
      // Reopening can commit while the completion is queued on the React Native runtime.
      if (current) setIsSearchVisible(false);
    };
    searchOpacity.set(
      withTiming(
        0,
        { duration: duration.instant, easing: easing.settle, reduceMotion: ReduceMotion.Never },
        (finished) => {
          if (finished) scheduleOnRN(finishClose);
        },
      ),
    );
    return () => {
      current = false;
    };
  }, [isSearching, isSearchVisible, reducedMotion, searchOpacity]);

  return (
    <SidebarActionsContext value={actions}>
      <SidebarRouteObserver
        cancelPending={cancelPending}
        connectionId={remoteTarget.connectionId}
        drawer={drawer}
        isOverlay={isOverlay}
        onCoveredChange={setIsRouteCovered}
        routeRef={routeRef}
        settingsOrigin={settingsOrigin}
        source={source}
      />
      <SidebarSelectionProvider
        scope={`${source === 'remote' ? `remote:${remoteTarget.connectionId ?? ''}` : 'phone'}:${viewMode}`}
      >
        {/* A fold at the column's trailing edge stays empty. */}
        <View
          accessibilityElementsHidden={isColumnHidden}
          className="flex-1"
          importantForAccessibility={isColumnHidden ? 'no-hide-descendants' : 'auto'}
          style={{ marginEnd: foldGap }}
          testID="sidebar"
        >
          {/* Search covers the sidebar instead of replacing it, so its list keeps its place. */}
          <ContentStack
            accessibilityElementsHidden={isSearching}
            size="fill"
            importantForAccessibility={isSearching ? 'no-hide-descendants' : 'auto'}
          >
            <SidebarBody dockHeight={dockHeight} />
            <SidebarHeader />
            <SidebarFooter
              accountMenuCovered={isSearching}
              covered={isSearching || (isOverlay && isRouteCovered)}
              dockHeight={dockHeight}
              onDockHeightChange={setDockHeight}
            />
          </ContentStack>
          {isSearchVisible && SearchPanel ? (
            <Animated.View
              accessibilityElementsHidden={!isSearching}
              className="absolute inset-0"
              importantForAccessibility={isSearching ? 'auto' : 'no-hide-descendants'}
              pointerEvents={isSearching ? 'auto' : 'none'}
              style={[{ backgroundColor: surfaceColor }, searchOverlayStyle]}
            >
              <View
                className="flex-1"
                style={
                  !isSearching && closingSearchWidth !== undefined
                    ? { width: closingSearchWidth }
                    : undefined
                }
              >
                <SidebarSearchPanel
                  SearchPanel={SearchPanel}
                  onClose={closeSearch}
                  onSelect={openSearchResult}
                  request={searchRequest}
                />
              </View>
            </Animated.View>
          ) : null}
        </View>
      </SidebarSelectionProvider>
    </SidebarActionsContext>
  );
}

type SidebarRoute = {
  page: string;
  params: ReturnType<typeof useGlobalSearchParams>;
  isOnSettings: boolean;
  getPageIdentity: () => string;
  connectionId: string | undefined;
  isOverlay: boolean;
  router: ReturnType<typeof useRouter>;
  source: ReturnType<typeof useChatSource>['source'];
};

type SettingsOrigin = { identity: string; covered: boolean };

/** Compare the exact route, including a nested page and the context carried by its entry. */
function getSidebarPageIdentity(page: string, params: SidebarRoute['params']) {
  return JSON.stringify([page, Object.entries(params).sort()]);
}

function SidebarRouteObserver({
  cancelPending,
  connectionId,
  drawer,
  isOverlay,
  onCoveredChange,
  routeRef,
  settingsOrigin,
  source,
}: {
  cancelPending: () => void;
  connectionId: SidebarRoute['connectionId'];
  drawer?: SidebarNavigation;
  isOverlay: boolean;
  onCoveredChange: (covered: boolean) => void;
  routeRef: RefObject<SidebarRoute | null>;
  settingsOrigin: RefObject<SettingsOrigin | null>;
  source: SidebarRoute['source'];
}) {
  const router = useRouter();
  const segments = useSegments();
  const params = useGlobalSearchParams();
  const page = '/' + segments.filter((segment) => !segment.startsWith('(')).join('/');
  const isOnSettings = page === '/settings' || page.startsWith('/settings/');
  const isRouteCovered = isOnSettings || page === '/search';

  useLayoutEffect(() => {
    routeRef.current = {
      page,
      params,
      isOnSettings,
      getPageIdentity: () => getSidebarPageIdentity(page, params),
      connectionId,
      isOverlay,
      router,
      source,
    };
  }, [connectionId, isOnSettings, isOverlay, page, params, routeRef, router, source]);

  useLayoutEffect(() => {
    if (!drawer) return;
    const origin = settingsOrigin.current;
    if (isOnSettings) {
      if (origin) origin.covered = true;
      return;
    }
    if (page === '/search') return;

    if (
      !isOverlay ||
      (origin?.covered && origin.identity !== getSidebarPageIdentity(page, params))
    ) {
      drawer.closeDrawer();
    }
    if (origin?.covered) settingsOrigin.current = null;
  }, [drawer, isOnSettings, isOverlay, page, params, settingsOrigin]);

  useLayoutEffect(() => onCoveredChange(isRouteCovered), [isRouteCovered, onCoveredChange]);

  // A link or notification may already have navigated while the drawer was closing.
  useLayoutEffect(() => cancelPending, [cancelPending, page, params]);

  return null;
}

function SidebarSearchPanel({
  SearchPanel,
  ...props
}: Omit<AppSearchPanelProps<SessionSearchResult>, 'isSelected'> & {
  SearchPanel: ComponentType<AppSearchPanelProps<SessionSearchResult>>;
}) {
  const { sessionId } = useConversationTarget({ kind: 'local' });
  const isSelected = useCallback(
    (result: SessionSearchResult) => result.kind === 'session' && result.item.id === sessionId,
    [sessionId],
  );
  return <SearchPanel {...props} isSelected={isSelected} />;
}
