import {
  type ComponentProps,
  memo,
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
} from 'react';
import {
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
  ReduceMotion,
  type SharedValue,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { useLiveReducedMotion } from '../../motion-preferences';
import { spring } from '../../motion/tokens';
import { useThemeColor } from '../../utils/use-theme-color';
import {
  IOS_EDGE_BACK_ACTIVE_OFFSET,
  IOS_EDGE_BACK_FAIL_OFFSET_Y,
  IOS_EDGE_BACK_HIT_WIDTH,
  IOS_EDGE_BACK_MAX_SCRIM_OPACITY,
  IOS_EDGE_BACK_UNDERLAY_PARALLAX,
  resolveEdgeBackVisualOffset,
  shouldCommitEdgeBack,
} from './edge-back';

const edgeBackSpring = {
  ...spring.settle,
  overshootClamping: true,
  reduceMotion: ReduceMotion.Never,
} as const;

type AnimatedViewStyle = ComponentProps<typeof Animated.View>['style'];
type IosTabRoute = { key: string };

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
  route,
  scrimBaseStyle,
  underlayScrimStyle,
}: IosTabScreenProps) {
  const isFocused = activityState === 2;
  const screenStyle = isFocused
    ? focusedScreenStyle
    : activityState === 1
      ? revealedScreenStyle
      : inactiveScreenStyle;

  return (
    <View
      accessibilityElementsHidden={!isFocused}
      collapsable={false}
      importantForAccessibility={isFocused ? 'auto' : 'no-hide-descendants'}
      pointerEvents={isFocused ? 'auto' : 'none'}
      style={screenStyle}
      testID={`ios-tab-screen-${route.key}`}
    >
      <Animated.View
        className="relative flex-1 overflow-hidden"
        style={[baseScreenStyle, animatedStyle]}
      >
        {render?.()}
        {isRevealed ? (
          <Animated.View pointerEvents="none" style={[scrimBaseStyle, underlayScrimStyle]} />
        ) : null}
      </Animated.View>
    </View>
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

/** Animate a previous tab when available or provide a short peek for local back actions. */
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
                    ...edgeBackSpring,
                    velocity: Math.max(0, velocity),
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
                dragOffset.set(reducedMotion ? 0 : withSpring(0, edgeBackSpring));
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
                ...edgeBackSpring,
                velocity,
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
      <View
        collapsable={false}
        className="relative flex-1 overflow-hidden"
        style={{ backgroundColor }}
      >
        {children}
      </View>
    </GestureDetector>
  );
}

export type IosTabDeckProps = {
  /** Stable route objects in native paint order. Unvisited tabs must be omitted. */
  routes: readonly IosTabRoute[];
  focusedKey: string;
  /** Invalidate a revealed tab if the navigation history changes mid-gesture. */
  history?: object;
  enabled: boolean;
  revealRouteKey: string | null;
  renderFor: (key: string) => (() => ReactNode) | undefined;
  onCommit: () => void;
};

export function IosTabDeck({
  routes,
  focusedKey,
  history,
  enabled,
  revealRouteKey,
  renderFor,
  onCommit,
}: IosTabDeckProps) {
  const [backgroundColor, scrimColor] = useThemeColor(['background', 'constant-black']);
  const { width: windowWidth } = useWindowDimensions();
  const safeWidth = Math.max(1, windowWidth);
  const reducedMotion = useLiveReducedMotion();

  const isRTL = I18nManager.isRTL;
  const rtlSign = isRTL ? -1 : 1;

  const dragOffset = useSharedValue(0);
  const [revealedState, setRevealedState] = useState<{
    focusedKey: string;
    revealKey: string;
    history: object | undefined;
  } | null>(null);
  const revealedKey =
    revealedState &&
    revealedState.focusedKey === focusedKey &&
    revealedState.history === history &&
    revealRouteKey === revealedState.revealKey
      ? revealedState.revealKey
      : null;

  useLayoutEffect(() => {
    cancelAnimation(dragOffset);
    dragOffset.set(0);
  }, [dragOffset, focusedKey]);

  useEffect(() => {
    if (enabled) return;
    cancelAnimation(dragOffset);
    dragOffset.set(0);
  }, [dragOffset, enabled]);

  const startReveal = useCallback(
    (key: string) => {
      setRevealedState({ focusedKey, revealKey: key, history });
    },
    [focusedKey, history],
  );

  const clearReveal = useCallback(() => {
    setRevealedState((prev) =>
      prev && prev.focusedKey === focusedKey && prev.history === history ? null : prev,
    );
  }, [focusedKey, history]);

  const commitEdgeBack = useCallback(() => {
    clearReveal();
    onCommit();
  }, [clearReveal, onCommit]);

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

  const baseScreenStyle = useMemo(() => ({ backgroundColor }), [backgroundColor]);
  const scrimBaseStyle = useMemo(
    () => [StyleSheet.absoluteFill, { backgroundColor: scrimColor }],
    [scrimColor],
  );
  return (
    <IosTabEdgeBackSurface
      backgroundColor={backgroundColor}
      clearReveal={clearReveal}
      commitEdgeBack={commitEdgeBack}
      dragOffset={dragOffset}
      enabled={enabled}
      isRTL={isRTL}
      reducedMotion={reducedMotion}
      revealRouteKey={revealRouteKey}
      rtlSign={rtlSign}
      safeWidth={safeWidth}
      startReveal={startReveal}
    >
      <View style={styles.screenContainer} testID="ios-tab-deck">
        {routes.map((route) => {
          const isFocused = route.key === focusedKey;
          const isRevealed = revealedKey === route.key;
          const animatedStyle =
            isFocused && enabled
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
              render={renderFor(route.key)}
              route={route}
              scrimBaseStyle={scrimBaseStyle}
              underlayScrimStyle={isRevealed ? underlayScrimStyle : undefined}
            />
          );
        })}
      </View>
    </IosTabEdgeBackSurface>
  );
}

const styles = StyleSheet.create({
  screenContainer: { flex: 1 },
  screenFocused: { opacity: 1, zIndex: 2 },
  screenInactive: { opacity: 0, zIndex: 0 },
  screenRevealed: { opacity: 1, zIndex: 1 },
});

const focusedScreenStyle = [StyleSheet.absoluteFill, styles.screenFocused];
const revealedScreenStyle = [StyleSheet.absoluteFill, styles.screenRevealed];
const inactiveScreenStyle = [StyleSheet.absoluteFill, styles.screenInactive];
