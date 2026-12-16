import { spring } from '@cherrystudio/ui/motion';
import { createStandardRouterNavigator, type NavigatorContentProps, TabRouter } from 'expo-router';
import type { ParamListBase, TabNavigationState } from 'expo-router/react-navigation';
import {
  type ComponentProps,
  memo,
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  AccessibilityInfo,
  I18nManager,
  type StyleProp,
  StyleSheet,
  useWindowDimensions,
  View,
  type ViewStyle,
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
import { Screen, ScreenContainer } from 'react-native-screens';
import { scheduleOnRN } from 'react-native-worklets';

import { useThemeColor } from '@/frontend/hooks/useThemeColor';

import { resolveDockTabs } from '../dockTabs';
import { mainTabsRouterOverride } from '../mainTabsRouter';
import { getNavStackRoute, NAV_ROUTE_MANIFEST } from '../navRouteManifest';
import {
  useHasLocalEdgeBack,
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
  resolveEdgeBackVisualOffset,
  resolveIosTabEdgeBack,
  shouldCommitEdgeBack,
} from './iosTabEdgeBack';

type AnimatedViewStyle = ComponentProps<typeof Animated.View>['style'];
type IosTabRoute = TabNavigationState<ParamListBase>['routes'][number];

type IosTabScreenProps = {
  activityState: 0 | 1 | 2;
  animatedStyle?: AnimatedViewStyle;
  baseScreenStyle: StyleProp<ViewStyle>;
  isRevealed: boolean;
  render?: () => ReactNode;
  route: IosTabRoute;
  scrimBaseStyle: StyleProp<ViewStyle>;
  underlayScrimStyle?: AnimatedViewStyle;
};

function areIosTabScreenPropsEqual(prev: IosTabScreenProps, next: IosTabScreenProps) {
  if (
    prev.activityState !== next.activityState ||
    prev.animatedStyle !== next.animatedStyle ||
    prev.baseScreenStyle !== next.baseScreenStyle ||
    prev.isRevealed !== next.isRevealed ||
    (next.isRevealed &&
      (prev.scrimBaseStyle !== next.scrimBaseStyle ||
        prev.underlayScrimStyle !== next.underlayScrimStyle))
  ) {
    return false;
  }

  if (prev.activityState === 0 && next.activityState === 0 && prev.route === next.route) {
    return true;
  }

  return prev.render === next.render;
}

const IosTabScreen = memo(function IosTabScreen({
  activityState,
  animatedStyle,
  baseScreenStyle,
  isRevealed,
  render,
  scrimBaseStyle,
  underlayScrimStyle,
}: IosTabScreenProps) {
  return (
    <Screen activityState={activityState} enabled style={StyleSheet.absoluteFill}>
      <Animated.View style={[baseScreenStyle, animatedStyle]}>
        {render?.()}
        {isRevealed ? (
          <Animated.View pointerEvents="none" style={[scrimBaseStyle, underlayScrimStyle]} />
        ) : null}
      </Animated.View>
    </Screen>
  );
}, areIosTabScreenPropsEqual);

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
 * Wraps the borderless iOS tab ScreenContainer in a leading-edge pan gesture for secondary views,
 * unpinned More modules, cross-tab pushed screens, and focus-scoped local edge-back handlers.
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

type IosMainTabsCreateProps = {
  routerHistory?: TabNavigationState<ParamListBase>['history'];
};

type IosMainTabsContentProps = NavigatorContentProps<
  object,
  Record<string, never>,
  object,
  IosMainTabsCreateProps
>;

function IosMainTabsContent({
  actions,
  descriptors,
  routerHistory,
  state,
}: IosMainTabsContentProps) {
  const { pinnedTabs, shellMode } = useNavigationShellLayout();
  const { isShellNavVisible } = useNavigationShellVisibility();
  const hasLocalEdgeBack = useHasLocalEdgeBack();
  const { invokeLocalBackHandler } = useNavigationShellActions();
  const [backgroundColor, scrimColor] = useThemeColor(['background', 'constant-black']);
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

  const dockTabs = useMemo(() => resolveDockTabs(pinnedTabs), [pinnedTabs]);
  const dockStackRoutes = useMemo(() => new Set(dockTabs.map(getNavStackRoute)), [dockTabs]);
  const focusedRoute = state.routes[state.index];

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
  const baseScreenStyle = useMemo(
    () => [styles.screenContent, { backgroundColor }],
    [backgroundColor],
  );
  const scrimBaseStyle = useMemo(
    () => [StyleSheet.absoluteFill, { backgroundColor: scrimColor }],
    [scrimColor],
  );
  const { routes } = state;
  const orderedVisitedRoutes = useMemo(() => {
    const moreRoutes: typeof routes = [];
    const otherRoutes: typeof routes = [];
    for (const route of routes) {
      if (!visitedKeys.has(route.key)) continue;
      if (route.name === moreStackRoute) {
        moreRoutes.push(route);
      } else {
        otherRoutes.push(route);
      }
    }
    return [...moreRoutes, ...otherRoutes];
  }, [moreStackRoute, routes, visitedKeys]);

  return (
    <IosTabEdgeBackSurface
      backgroundColor={backgroundColor}
      clearReveal={clearReveal}
      commitEdgeBack={commitEdgeBack}
      dragOffset={dragOffset}
      enabled={isEdgeBackEnabled}
      isRTL={isRTL}
      reducedMotion={reducedMotion}
      revealRouteKey={revealRouteKey}
      rtlSign={rtlSign}
      safeWidth={safeWidth}
      startReveal={startReveal}
    >
      <ScreenContainer enabled style={styles.screenContainer}>
        {orderedVisitedRoutes.map((route) => {
          const isFocused = route.key === focusedRoute.key;
          const isRevealed = revealedKey === route.key;
          const animatedStyle =
            isFocused && isEdgeBackEnabled
              ? foregroundAnimatedStyle
              : isRevealed
                ? underlayAnimatedStyle
                : undefined;
          return (
            <IosTabScreen
              activityState={isFocused ? 2 : isRevealed ? 1 : 0}
              animatedStyle={animatedStyle}
              baseScreenStyle={baseScreenStyle}
              isRevealed={isRevealed}
              key={route.key}
              render={descriptors[route.key]?.render}
              route={route}
              scrimBaseStyle={scrimBaseStyle}
              underlayScrimStyle={isRevealed ? underlayScrimStyle : undefined}
            />
          );
        })}
      </ScreenContainer>
    </IosTabEdgeBackSurface>
  );
}

const IosMainTabs = createStandardRouterNavigator(IosMainTabsContent, TabRouter, {
  createProps: ({ state }) => ({
    routerHistory: (state as TabNavigationState<ParamListBase>).history,
  }),
});

/**
 * Borderless iOS keep-alive tab navigator using React Native Screens without a system `UITabBar`.
 * Floating navigation is rendered externally by `FloatingNavDock` (`BottomTabBar`), while
 * `IosTabEdgeBackSurface` preserves leading-edge swipe-back for secondary views and unpinned modules.
 */
export function MainTabsNavigator() {
  return (
    <IosMainTabs backBehavior="history" UNSTABLE_router={mainTabsRouterOverride}>
      <IosMainTabs.Screen name={NAV_ROUTE_MANIFEST.chat.stackRoute} />
      <IosMainTabs.Screen name={NAV_ROUTE_MANIFEST.agents.stackRoute} />
      <IosMainTabs.Screen name={NAV_ROUTE_MANIFEST.skills.stackRoute} />
      <IosMainTabs.Screen name={NAV_ROUTE_MANIFEST.drawings.stackRoute} />
      <IosMainTabs.Screen name={NAV_ROUTE_MANIFEST.files.stackRoute} />
      <IosMainTabs.Screen name={NAV_ROUTE_MANIFEST.mcp.stackRoute} />
      <IosMainTabs.Screen name={NAV_ROUTE_MANIFEST.plugins.stackRoute} />
      <IosMainTabs.Screen name={NAV_ROUTE_MANIFEST.builtinTools.stackRoute} />
      <IosMainTabs.Screen name={NAV_ROUTE_MANIFEST.devices.stackRoute} />
      <IosMainTabs.Screen name={NAV_ROUTE_MANIFEST.ssh.stackRoute} />
      <IosMainTabs.Screen name={NAV_ROUTE_MANIFEST.agentMarket.stackRoute} />
      <IosMainTabs.Screen name={NAV_ROUTE_MANIFEST.more.stackRoute} />
    </IosMainTabs>
  );
}

const styles = StyleSheet.create({
  screenContainer: { flex: 1 },
  screenContent: { flex: 1, position: 'relative', overflow: 'hidden' },
});
