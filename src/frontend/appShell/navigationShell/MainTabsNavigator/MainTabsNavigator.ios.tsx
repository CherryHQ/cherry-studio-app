import { spring } from '@cherrystudio/ui/motion';
import { createStandardRouterNavigator, type NavigatorContentProps, TabRouter } from 'expo-router';
import type { ParamListBase, TabNavigationState } from 'expo-router/react-navigation';
import {
  type ComponentProps,
  type ReactNode,
  useCallback,
  useDeferredValue,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useTranslation } from 'react-i18next';
import {
  AccessibilityInfo,
  I18nManager,
  StyleSheet,
  useWindowDimensions,
  View,
} from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  cancelAnimation,
  type SharedValue,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
} from 'react-native-reanimated';
import { SafeAreaListener, useSafeAreaInsets } from 'react-native-safe-area-context';
import { Screen, ScreenContainer, Tabs } from 'react-native-screens';
import { scheduleOnRN } from 'react-native-worklets';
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
  useHasLocalEdgeBack,
  useIsTabBarMinimizeLocked,
  useNavigationShellActions,
  useNavigationShellLayout,
  useNavigationShellVisibility,
} from '../state';
import {
  IOS_EDGE_BACK_ACTIVE_OFFSET,
  IOS_EDGE_BACK_FAIL_OFFSET_Y,
  IOS_EDGE_BACK_HIT_WIDTH,
  IOS_EDGE_BACK_MAX_SCRIM_OPACITY,
  IOS_EDGE_BACK_UNDERLAY_PARALLAX,
  orderMoreContainerRoutes,
  resolveEdgeBackVisualOffset,
  resolveIosTabEdgeBack,
  shouldCommitEdgeBack,
} from './iosTabEdgeBack';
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

type IosTabEdgeBackSurfaceProps = {
  backgroundColor: string;
  children: ReactNode;
  clearReveal: () => void;
  commitEdgeBack: () => void;
  dragOffset: SharedValue<number>;
  enabled: boolean;
  isRTL: boolean;
  reducedMotion: boolean;
  revealRouteKey: string | null;
  rtlSign: number;
  safeWidth: number;
  startReveal: (key: string) => void;
};

/**
 * Owns one dedicated `Gesture.Pan()` instance per `<Tabs.Screen>` so RNGH never shares or
 * reassigns a worklet-frozen `handlerTag` across separate `GestureDetector` hosts.
 */
function IosTabEdgeBackSurface({
  backgroundColor,
  children,
  clearReveal,
  commitEdgeBack,
  dragOffset,
  enabled,
  isRTL,
  reducedMotion,
  revealRouteKey,
  rtlSign,
  safeWidth,
  startReveal,
}: IosTabEdgeBackSurfaceProps) {
  const revealsUnderlay = revealRouteKey !== null;

  const gesture = useMemo(
    () =>
      Gesture.Pan()
        .enabled(enabled)
        .hitSlop(
          isRTL
            ? { right: 0, width: IOS_EDGE_BACK_HIT_WIDTH }
            : { left: 0, width: IOS_EDGE_BACK_HIT_WIDTH },
        )
        .maxPointers(1)
        .activeOffsetX(isRTL ? -IOS_EDGE_BACK_ACTIVE_OFFSET : IOS_EDGE_BACK_ACTIVE_OFFSET)
        .failOffsetX(isRTL ? IOS_EDGE_BACK_ACTIVE_OFFSET : -IOS_EDGE_BACK_ACTIVE_OFFSET)
        .failOffsetY([-IOS_EDGE_BACK_FAIL_OFFSET_Y, IOS_EDGE_BACK_FAIL_OFFSET_Y])
        .onStart(() => {
          'worklet';
          cancelAnimation(dragOffset);
          if (revealRouteKey != null) {
            scheduleOnRN(startReveal, revealRouteKey);
          }
        })
        .onUpdate((event) => {
          'worklet';
          if (reducedMotion) {
            dragOffset.set(0);
            return;
          }
          const directional = event.translationX * rtlSign;
          dragOffset.set(resolveEdgeBackVisualOffset(directional, safeWidth, revealsUnderlay));
        })
        .onEnd((event, success) => {
          'worklet';
          const directional = event.translationX * rtlSign;
          const velocity = event.velocityX * rtlSign;
          if (success && shouldCommitEdgeBack(directional, velocity, safeWidth, revealsUnderlay)) {
            if (revealsUnderlay && !reducedMotion) {
              dragOffset.set(
                withSpring(
                  safeWidth,
                  {
                    ...spring.settle,
                    velocity: Math.max(0, velocity),
                    overshootClamping: true,
                  },
                  (finished) => {
                    if (finished) {
                      scheduleOnRN(commitEdgeBack);
                    }
                  },
                ),
              );
            } else {
              scheduleOnRN(commitEdgeBack);
              if (dragOffset.get() !== 0) {
                dragOffset.set(
                  reducedMotion ? 0 : withSpring(0, { ...spring.settle, overshootClamping: true }),
                );
              }
            }
            return;
          }

          if (reducedMotion) {
            dragOffset.set(0);
            if (revealsUnderlay) {
              scheduleOnRN(clearReveal);
            }
            return;
          }

          dragOffset.set(
            withSpring(
              0,
              {
                ...spring.settle,
                velocity,
                overshootClamping: true,
              },
              (finished) => {
                if (finished && revealsUnderlay) {
                  scheduleOnRN(clearReveal);
                }
              },
            ),
          );
        }),
    [
      clearReveal,
      commitEdgeBack,
      dragOffset,
      enabled,
      isRTL,
      reducedMotion,
      revealRouteKey,
      revealsUnderlay,
      rtlSign,
      safeWidth,
      startReveal,
    ],
  );

  return (
    <GestureDetector gesture={gesture}>
      <View collapsable={false} style={[styles.screenContent, { backgroundColor }]}>
        {children}
      </View>
    </GestureDetector>
  );
}

type NativeMainTabsCreateProps = {
  routerHistory?: TabNavigationState<ParamListBase>['history'];
};

type NativeMainTabsContentProps = NavigatorContentProps<
  object,
  Record<string, never>,
  object,
  NativeMainTabsCreateProps
>;

function NativeMainTabsContent({
  actions,
  descriptors,
  routerHistory,
  state,
}: NativeMainTabsContentProps) {
  const { pinnedTabs, shellMode } = useNavigationShellLayout();
  const { isDockVisible, isShellNavVisible } = useNavigationShellVisibility();
  const hasLocalEdgeBack = useHasLocalEdgeBack();
  const {
    invokeLocalBackHandler,
    navigateToDestination,
    reorderMiddleTab,
    reportDockHeight,
    reportTabBarInlineMetrics,
    unpinTabFromDock,
  } = useNavigationShellActions();
  const isTabBarMinimizeLocked = useIsTabBarMinimizeLocked();
  const { theme } = useUniwind();
  const [backgroundColor, foregroundColor, scrimColor] = useThemeColor([
    'background',
    'foreground',
    'constant-black',
  ]);
  const outerInsets = useSafeAreaInsets();
  const { width: windowWidth } = useWindowDimensions();
  const safeWidth = Math.max(1, windowWidth);
  const initialReducedMotion = useReducedMotion();
  const [reducedMotion, setReducedMotion] = useState(Boolean(initialReducedMotion));
  useEffect(() => {
    let active = true;
    void AccessibilityInfo.isReduceMotionEnabled?.()
      .then((enabled) => {
        if (active) setReducedMotion(enabled);
      })
      .catch(() => {});
    const subscription = AccessibilityInfo.addEventListener?.(
      'reduceMotionChanged',
      setReducedMotion,
    );
    return () => {
      active = false;
      subscription?.remove();
    };
  }, []);
  const isRTL = I18nManager.isRTL;
  const rtlSign = isRTL ? -1 : 1;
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

  const edgeBack = useMemo(
    () =>
      resolveIosTabEdgeBack({
        dockStackRoutes,
        focusedRoute,
        hasLocalEdgeBack,
        history: routerHistory,
        isShellNavVisible,
        routes: state.routes,
        shellMode,
        visitedKeys,
      }),
    [
      dockStackRoutes,
      focusedRoute,
      hasLocalEdgeBack,
      isShellNavVisible,
      routerHistory,
      shellMode,
      state.routes,
      visitedKeys,
    ],
  );
  const isEdgeBackEnabled = edgeBack.kind !== 'disabled';
  const revealRouteKey = edgeBack.kind === 'tab-back' ? edgeBack.revealRouteKey : null;

  const dragOffset = useSharedValue(0);
  const [revealedState, setRevealedState] = useState<{
    focusedKey: string;
    revealKey: string;
    routerHistory: TabNavigationState<ParamListBase>['history'];
  } | null>(null);
  const revealedKey =
    revealedState &&
    revealedState.focusedKey === focusedRoute.key &&
    revealedState.routerHistory === routerHistory &&
    revealRouteKey === revealedState.revealKey
      ? revealedState.revealKey
      : null;

  useLayoutEffect(() => {
    cancelAnimation(dragOffset);
    dragOffset.set(0);
  }, [dragOffset, focusedRoute.key]);

  useEffect(() => {
    if (edgeBack.kind !== 'disabled') return;
    cancelAnimation(dragOffset);
    dragOffset.set(0);
  }, [dragOffset, edgeBack.kind]);

  const startReveal = useCallback(
    (key: string) => {
      setRevealedState({ focusedKey: focusedRoute.key, revealKey: key, routerHistory });
    },
    [focusedRoute.key, routerHistory],
  );

  const clearReveal = useCallback(() => {
    setRevealedState((prev) =>
      prev && prev.focusedKey === focusedRoute.key && prev.routerHistory === routerHistory
        ? null
        : prev,
    );
  }, [focusedRoute.key, routerHistory]);

  const latestEdgeBackRef = useRef({
    focusedKey: focusedRoute.key,
    kind: edgeBack.kind,
    routerHistory,
  });
  useLayoutEffect(() => {
    latestEdgeBackRef.current = {
      focusedKey: focusedRoute.key,
      kind: edgeBack.kind,
      routerHistory,
    };
  }, [edgeBack.kind, focusedRoute.key, routerHistory]);

  const commitEdgeBack = useCallback(() => {
    setRevealedState((prev) =>
      prev && prev.focusedKey === focusedRoute.key && prev.routerHistory === routerHistory
        ? null
        : prev,
    );
    const current = latestEdgeBackRef.current;
    if (
      current.focusedKey !== focusedRoute.key ||
      current.routerHistory !== routerHistory ||
      current.kind !== edgeBack.kind
    ) {
      return;
    }
    if (edgeBack.kind === 'local-handler') {
      invokeLocalBackHandler();
    } else if (edgeBack.kind === 'tab-back') {
      actions.back();
    }
  }, [actions, edgeBack.kind, focusedRoute.key, invokeLocalBackHandler, routerHistory]);

  const foregroundAnimatedStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: dragOffset.get() * rtlSign }],
  }));
  const underlayAnimatedStyle = useAnimatedStyle(() => {
    const progress = Math.min(1, Math.max(0, dragOffset.get() / safeWidth));
    return {
      transform: [
        { translateX: -safeWidth * IOS_EDGE_BACK_UNDERLAY_PARALLAX * (1 - progress) * rtlSign },
      ],
    };
  });
  const underlayScrimStyle = useAnimatedStyle(() => {
    const progress = Math.min(1, Math.max(0, dragOffset.get() / safeWidth));
    return {
      opacity: IOS_EDGE_BACK_MAX_SCRIM_OPACITY * (1 - progress),
    };
  });

  const moreStackRoute = getNavStackRoute('more');
  const moreContainerRoutes = useMemo(
    () => orderMoreContainerRoutes(state.routes, moreStackRoute, dockStackRoutes, visitedKeys),
    [dockStackRoutes, moreStackRoute, state.routes, visitedKeys],
  );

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
            <IosTabEdgeBackSurface
              backgroundColor={backgroundColor}
              clearReveal={clearReveal}
              commitEdgeBack={commitEdgeBack}
              dragOffset={dragOffset}
              enabled={isSelected && isEdgeBackEnabled}
              isRTL={isRTL}
              reducedMotion={reducedMotion}
              revealRouteKey={isSelected ? revealRouteKey : null}
              rtlSign={rtlSign}
              safeWidth={safeWidth}
              startReveal={startReveal}
            >
              {tabId === 'more' ? (
                <ScreenContainer enabled style={styles.screenContainer}>
                  {moreContainerRoutes.map((moreRoute) => {
                    const isMoreFocused = moreRoute.key === focusedRoute.key;
                    const isMoreRevealed = revealedKey === moreRoute.key;
                    return (
                      <Screen
                        activityState={isMoreFocused ? 2 : isMoreRevealed ? 1 : 0}
                        enabled
                        key={moreRoute.key}
                        style={StyleSheet.absoluteFill}
                      >
                        <Animated.View
                          style={[
                            styles.screenContent,
                            isMoreFocused
                              ? foregroundAnimatedStyle
                              : isMoreRevealed
                                ? underlayAnimatedStyle
                                : undefined,
                          ]}
                        >
                          {descriptors[moreRoute.key]?.render()}
                          {isMoreRevealed ? (
                            <Animated.View
                              pointerEvents="none"
                              style={[
                                StyleSheet.absoluteFill,
                                { backgroundColor: scrimColor },
                                underlayScrimStyle,
                              ]}
                            />
                          ) : null}
                        </Animated.View>
                      </Screen>
                    );
                  })}
                </ScreenContainer>
              ) : route && visitedKeys.has(route.key) ? (
                <Animated.View
                  key={route.key}
                  style={[
                    styles.screenContent,
                    route.key === focusedRoute.key ? foregroundAnimatedStyle : undefined,
                  ]}
                >
                  {descriptors[route.key]?.render()}
                </Animated.View>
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
            </IosTabEdgeBackSurface>
          </Tabs.Screen>
        );
      })}
    </Tabs.Host>
  );
}

const NativeMainTabs = createStandardRouterNavigator(NativeMainTabsContent, TabRouter, {
  createProps: ({ state }) => ({
    routerHistory: (state as TabNavigationState<ParamListBase>).history,
  }),
});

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
