import { createStandardRouterNavigator, type NavigatorContentProps, TabRouter } from 'expo-router';
import {
  Fragment,
  type ComponentProps,
  useDeferredValue,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';
import { SafeAreaListener, useSafeAreaInsets } from 'react-native-safe-area-context';
import { Screen, ScreenContainer, Tabs } from 'react-native-screens';
import { useUniwind } from 'uniwind';

import { useThemeColor } from '@/frontend/hooks/useThemeColor';
import { isLiquidGlassAvailable } from '@/frontend/utils/constants';
import type { NavigationPinTabId } from '@/shared/data/preference/preferenceSchema';

import {
  type TabBarMenuAction,
  type TabBarMenuActionEvent,
  TabBarMenuAnchorView,
  type TabBarMenuItem,
  TabBarScrollBindingView,
  TabBarStateObserverView,
} from '../../../../../modules/tab-bar-menu';
import { resolveActiveDockTab, resolveDockPopoverActions, resolveDockTabs } from '../dockTabs';
import { mainTabsRouterOverride } from '../mainTabsRouter';
import {
  getNavStackRoute,
  getNavTitleKey,
  NAV_DESTINATION_IDS,
  NAV_ROUTE_MANIFEST,
  type NavTabId,
} from '../navRouteManifest';
import {
  DEFAULT_IOS_NATIVE_TAB_BAR_HEIGHT,
  DEFAULT_TAB_BAR_INLINE_METRICS,
  useIsTabBarMinimizeLocked,
  useNavigationShellActions,
  useNavigationShellLayout,
  useNavigationShellVisibility,
} from '../state';
import { navTabBarIcons } from './navTabBarIcons';

const MINIMIZED_TAB_BAR_THRESHOLD = DEFAULT_IOS_NATIVE_TAB_BAR_HEIGHT - 8;

const tabIdsByStackRoute = new Map<string, NavTabId>();
for (const id of NAV_DESTINATION_IDS) {
  if (id !== 'settings') tabIdsByStackRoute.set(getNavStackRoute(id), id);
}

const repeatedTabSelection = { popToRoot: false, scrollToTop: false };
type TabsHostProps = ComponentProps<typeof Tabs.Host>;

function NativeTabBarInsetObserver({
  outerBottomInset,
  reportDockHeight,
}: {
  outerBottomInset: number;
  reportDockHeight: (height: number) => void;
}) {
  // A native inset event can already be queued when the tab or dock visibility changes.
  const isObserving = useRef(false);
  useLayoutEffect(() => {
    isObserving.current = true;
    return () => {
      isObserving.current = false;
    };
  }, []);

  return (
    <SafeAreaListener
      onChange={({ insets }) => {
        const extraBottomInset = Math.round(insets.bottom - outerBottomInset);
        // Ignore minimized or accessory-inflated bar heights so dock clearance stays canonical.
        if (isObserving.current && extraBottomInset >= MINIMIZED_TAB_BAR_THRESHOLD) {
          reportDockHeight(extraBottomInset);
        }
      }}
      pointerEvents="none"
      style={StyleSheet.absoluteFill}
    />
  );
}

function NativeMainTabsContent({ state, descriptors }: NavigatorContentProps<object>) {
  const { pinnedTabs, shellMode } = useNavigationShellLayout();
  const { isDockVisible } = useNavigationShellVisibility();
  const {
    navigateToDestination,
    reorderMiddleTab,
    reportDockHeight,
    reportTabBarInlineMetrics,
    unpinTabFromDock,
  } = useNavigationShellActions();
  const isTabBarMinimizeLocked = useIsTabBarMinimizeLocked();
  const { theme } = useUniwind();
  const [backgroundColor, foregroundColor] = useThemeColor(['background', 'foreground']);
  const outerInsets = useSafeAreaInsets();
  const { t } = useTranslation();

  const dockTabs = useMemo(() => resolveDockTabs(pinnedTabs), [pinnedTabs]);
  const dockStackRoutes = useMemo(() => new Set(dockTabs.map(getNavStackRoute)), [dockTabs]);
  const tabBarMenuItems = useMemo<TabBarMenuItem[]>(() => {
    const items: TabBarMenuItem[] = [];
    for (const id of pinnedTabs) {
      const { canMoveLeft, canMoveRight, canUnpin } = resolveDockPopoverActions(pinnedTabs, id);
      const actions: TabBarMenuAction[] = [];
      if (canMoveLeft) {
        actions.push({ id: 'move-left', title: t('navigation.moveLeft') });
      }
      if (canMoveRight) {
        actions.push({ id: 'move-right', title: t('navigation.moveRight') });
      }
      if (canUnpin) {
        actions.push({ destructive: true, id: 'unpin', title: t('navigation.unpinFromDock') });
      }
      if (actions.length > 0) {
        items.push({ actions, screenKey: getNavStackRoute(id) });
      }
    }
    return items;
  }, [pinnedTabs, t]);
  const handleTabBarMenuAction = ({ actionId, screenKey }: TabBarMenuActionEvent) => {
    const tabId = tabIdsByStackRoute.get(screenKey);
    if (!tabId || tabId === 'chat' || tabId === 'more') return;
    const pinnedId: NavigationPinTabId = tabId;
    const currentIndex = pinnedTabs.indexOf(pinnedId);
    if (currentIndex < 0) return;
    if (actionId === 'move-left') {
      reorderMiddleTab(pinnedId, currentIndex - 1);
    } else if (actionId === 'move-right') {
      reorderMiddleTab(pinnedId, currentIndex + 1);
    } else if (actionId === 'unpin') {
      unpinTabFromDock(pinnedId);
    }
  };
  const focusedRoute = state.routes[state.index];
  const focusedTabId = tabIdsByStackRoute.get(focusedRoute.name);
  const activeDockTab = resolveActiveDockTab(focusedTabId, pinnedTabs) ?? 'chat';
  const selectedScreenKey = getNavStackRoute(activeDockTab);

  const [visitedKeys, setVisitedKeys] = useState(() => new Set([focusedRoute.key]));
  if (!visitedKeys.has(focusedRoute.key)) {
    setVisitedKeys(new Set(visitedKeys).add(focusedRoute.key));
  }

  const [provenance, setProvenance] = useState(0);
  const navStateRequest = useMemo(
    () => ({ selectedScreenKey, baseProvenance: provenance }),
    [provenance, selectedScreenKey],
  );
  // Let the router reconcile a native tap before sending the next controlled selection.
  const deferredRequest = useDeferredValue(navStateRequest);
  const tabBarMinimizeBehavior =
    !isLiquidGlassAvailable || activeDockTab === 'drawings' || isTabBarMinimizeLocked
      ? 'never'
      : activeDockTab === 'chat'
        ? 'onScrollUp'
        : 'onScrollDown';
  useEffect(() => {
    if (tabBarMinimizeBehavior === 'never') {
      reportTabBarInlineMetrics(DEFAULT_TAB_BAR_INLINE_METRICS);
    }
  }, [reportTabBarInlineMetrics, tabBarMinimizeBehavior]);
  const onTabSelected: NonNullable<TabsHostProps['onTabSelected']> = ({
    nativeEvent: { selectedScreenKey: nextKey, provenance: nextProvenance, actionOrigin },
  }) => {
    setProvenance((current) => Math.max(current, nextProvenance));
    const tabId = tabIdsByStackRoute.get(nextKey);
    if (actionOrigin !== 'programmatic-js' && tabId && dockStackRoutes.has(nextKey)) {
      navigateToDestination(tabId);
    }
  };

  return (
    <Tabs.Host
      colorScheme={theme === 'dark' ? 'dark' : 'light'}
      ios={{
        tabBarControllerMode: 'tabBar',
        tabBarHiddenAnimationEnabled: true,
        tabBarMinimizeBehavior,
        tabBarTintColor: foregroundColor,
      }}
      nativeContainerStyle={{ backgroundColor }}
      navStateRequest={
        dockStackRoutes.has(deferredRequest.selectedScreenKey) ? deferredRequest : navStateRequest
      }
      onTabSelected={onTabSelected}
      onTabSelectionRejected={({ nativeEvent }) =>
        setProvenance((current) => Math.max(current, nativeEvent.provenance))
      }
      rejectStaleNavStateUpdates
      tabBarHidden={!isDockVisible}
    >
      {dockTabs.map((tabId) => {
        const stackRoute = getNavStackRoute(tabId);
        const route = state.routes.find(({ name }) => name === stackRoute);
        const { icon, selectedIcon } = navTabBarIcons[tabId];
        const isSelected = selectedScreenKey === stackRoute;

        return (
          <Tabs.Screen
            ios={{
              icon: { type: 'imageSource', imageSource: icon, renderingMode: 'template' },
              selectedIcon: {
                type: 'imageSource',
                imageSource: selectedIcon,
                renderingMode: 'template',
              },
              overrideScrollViewContentInsetAdjustmentBehavior: false,
            }}
            key={stackRoute}
            screenKey={stackRoute}
            specialEffects={{ repeatedTabSelection }}
            style={{ backgroundColor }}
            tabBarItemAccessibilityLabel={t(getNavTitleKey(tabId))}
            tabBarItemTestID={`floating-nav-tab-${tabId}`}
            title=""
          >
            <View collapsable={false} style={[styles.screenContent, { backgroundColor }]}>
              {tabId === 'more' ? (
                <ScreenContainer enabled style={styles.screenContainer}>
                  {state.routes.map(({ key, name }) =>
                    visitedKeys.has(key) && (name === stackRoute || !dockStackRoutes.has(name)) ? (
                      <Screen
                        activityState={key === focusedRoute.key ? 2 : 0}
                        enabled
                        key={key}
                        style={StyleSheet.absoluteFill}
                      >
                        {descriptors[key]?.render()}
                      </Screen>
                    ) : null,
                  )}
                </ScreenContainer>
              ) : route && visitedKeys.has(route.key) ? (
                <Fragment key={route.key}>{descriptors[route.key]?.render()}</Fragment>
              ) : null}
              {isSelected && TabBarMenuAnchorView ? (
                <TabBarMenuAnchorView
                  enabled={isDockVisible && shellMode === 'compact-dock'}
                  items={tabBarMenuItems}
                  onAction={handleTabBarMenuAction}
                />
              ) : null}
              {isSelected &&
              isLiquidGlassAvailable &&
              tabId !== 'chat' &&
              TabBarScrollBindingView ? (
                <TabBarScrollBindingView
                  bindingKey={focusedRoute.key}
                  edgeEffect="soft"
                  enabled={isDockVisible && shellMode === 'compact-dock'}
                />
              ) : null}
              {isSelected &&
              isLiquidGlassAvailable &&
              isDockVisible &&
              shellMode === 'compact-dock' &&
              TabBarStateObserverView ? (
                <TabBarStateObserverView
                  enabled={tabBarMinimizeBehavior !== 'never'}
                  onStateChange={reportTabBarInlineMetrics}
                  outerBottomInset={outerInsets.bottom}
                />
              ) : null}
              {isSelected && isDockVisible && shellMode === 'compact-dock' ? (
                <NativeTabBarInsetObserver
                  outerBottomInset={outerInsets.bottom}
                  reportDockHeight={reportDockHeight}
                />
              ) : null}
            </View>
          </Tabs.Screen>
        );
      })}
    </Tabs.Host>
  );
}

const NativeMainTabs = createStandardRouterNavigator(NativeMainTabsContent, TabRouter);

export function MainTabsNavigator() {
  return (
    <NativeMainTabs backBehavior="history" UNSTABLE_router={mainTabsRouterOverride}>
      <NativeMainTabs.Screen name={NAV_ROUTE_MANIFEST.chat.stackRoute} />
      <NativeMainTabs.Screen name={NAV_ROUTE_MANIFEST.agents.stackRoute} />
      <NativeMainTabs.Screen name={NAV_ROUTE_MANIFEST.drawings.stackRoute} />
      <NativeMainTabs.Screen name={NAV_ROUTE_MANIFEST.plugins.stackRoute} />
      <NativeMainTabs.Screen name={NAV_ROUTE_MANIFEST.marketplace.stackRoute} />
      <NativeMainTabs.Screen name={NAV_ROUTE_MANIFEST.files.stackRoute} />
      <NativeMainTabs.Screen name={NAV_ROUTE_MANIFEST.devices.stackRoute} />
      <NativeMainTabs.Screen name={NAV_ROUTE_MANIFEST.more.stackRoute} />
    </NativeMainTabs>
  );
}

const styles = StyleSheet.create({
  screenContainer: { flex: 1 },
  screenContent: { flex: 1, position: 'relative', overflow: 'hidden' },
});
