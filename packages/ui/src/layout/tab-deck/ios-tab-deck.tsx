import {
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
  withTiming,
} from 'react-native-reanimated';
import { Screen, ScreenContainer } from 'react-native-screens';
import { scheduleOnRN, scheduleOnUI } from 'react-native-worklets';

import { useLiveReducedMotion } from '../../motion-preferences';
import { duration, easing, spring } from '../../motion/tokens';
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

const peerFadeTiming = {
  duration: duration.selectionExit,
  easing: easing.settle,
  reduceMotion: ReduceMotion.Never,
} as const;

const drillFadeTiming = {
  duration: duration.fast,
  easing: easing.settle,
  reduceMotion: ReduceMotion.Never,
} as const;

const slideTiming = {
  duration: duration.base,
  easing: easing.sheet,
  reduceMotion: ReduceMotion.Never,
} as const;

export type IosTabTransitionMode = 'fade' | 'push' | 'pop' | 'instant';

type TabScreenMotionKind =
  | 'settled-hidden'
  | 'settled-visible'
  | 'fade-in'
  | 'fade-out'
  | 'fade-hold'
  | 'push-in'
  | 'push-underlay'
  | 'pop-out'
  | 'pop-underlay';

type TabScreenMotion = {
  readonly kind: TabScreenMotionKind;
  readonly token: number;
  readonly fastDuration?: boolean;
};

const SETTLED_HIDDEN_MOTION: TabScreenMotion = { kind: 'settled-hidden', token: 0 };
const SETTLED_VISIBLE_MOTION: TabScreenMotion = { kind: 'settled-visible', token: 0 };

type ActiveTransition = {
  readonly token: number;
  readonly mode: 'fade' | 'push' | 'pop' | 'drill-fade';
  readonly fromKey: string | null;
  readonly toKey: string;
  readonly enteringOnTop: boolean;
};

type EdgeCommitGuard = {
  readonly fromKey: string;
  readonly toKey: string;
};

type IosTabRoute = {
  key: string;
  name?: string;
  params?: unknown;
  path?: string;
  state?: unknown;
};

type IosTabScreenProps = {
  activityState: 0 | 1 | 2;
  baseScreenStyle: StyleProp<ViewStyle>;
  dragOffset: SharedValue<number>;
  isDraggingEdge: SharedValue<number>;
  isEdgeForeground: boolean;
  isEdgeUnderlay: boolean;
  motion: TabScreenMotion;
  onTransitionEnd: (token: number) => void;
  reducedMotion: boolean;
  render?: () => ReactNode;
  route: IosTabRoute;
  rtlSign: number;
  safeWidth: number;
  scrimBaseStyle: StyleProp<ViewStyle>;
};

function isMotionInitiallyVisible(motion: TabScreenMotion, reducedMotion: boolean): boolean {
  if (
    motion.kind === 'settled-visible' ||
    motion.kind === 'fade-out' ||
    motion.kind === 'fade-hold' ||
    motion.kind === 'push-underlay' ||
    motion.kind === 'pop-out'
  ) {
    return true;
  }
  return reducedMotion && motion.kind === 'settled-hidden';
}

function areIosTabScreenPropsEqual(prev: IosTabScreenProps, next: IosTabScreenProps) {
  if (
    prev.activityState !== next.activityState ||
    prev.baseScreenStyle !== next.baseScreenStyle ||
    prev.dragOffset !== next.dragOffset ||
    prev.isDraggingEdge !== next.isDraggingEdge ||
    prev.isEdgeForeground !== next.isEdgeForeground ||
    prev.isEdgeUnderlay !== next.isEdgeUnderlay ||
    prev.motion !== next.motion ||
    prev.reducedMotion !== next.reducedMotion ||
    prev.rtlSign !== next.rtlSign ||
    prev.safeWidth !== next.safeWidth ||
    prev.scrimBaseStyle !== next.scrimBaseStyle
  ) {
    return false;
  }

  if (
    prev.activityState === 0 &&
    next.activityState === 0 &&
    prev.route.key === next.route.key &&
    prev.route.state === next.route.state &&
    prev.route.params === next.route.params &&
    prev.route.path === next.route.path
  ) {
    return true;
  }

  return prev.render === next.render;
}

function startTabScreenMotion(
  motionKind: TabScreenMotionKind,
  token: number,
  fastDuration: boolean,
  reducedMotion: boolean,
  isEdgeUnderlay: boolean,
  safeWidth: number,
  rtlSign: number,
  opacity: SharedValue<number>,
  translateX: SharedValue<number>,
  scrimOpacity: SharedValue<number>,
  onComplete: (completedToken: number) => void,
) {
  'worklet';
  cancelAnimation(opacity);
  cancelAnimation(translateX);
  cancelAnimation(scrimOpacity);

  if (isEdgeUnderlay) {
    opacity.set(1);
    translateX.set(0);
    scrimOpacity.set(0);
    return;
  }

  const fadeConfig = fastDuration ? drillFadeTiming : peerFadeTiming;

  switch (motionKind) {
    case 'settled-visible':
    case 'fade-hold':
      opacity.set(1);
      translateX.set(0);
      scrimOpacity.set(0);
      break;

    case 'settled-hidden':
      // Under Reduce Motion, keep cached hidden screens at opacity 1 so revisiting them
      // has zero blank-frame window before the UI thread worklet runs.
      opacity.set(reducedMotion ? 1 : 0);
      translateX.set(0);
      scrimOpacity.set(0);
      break;

    case 'fade-in':
      translateX.set(0);
      scrimOpacity.set(0);
      if (reducedMotion && !fastDuration) {
        opacity.set(1);
        scheduleOnRN(onComplete, token);
        break;
      }
      if (fastDuration && reducedMotion && opacity.get() >= 0.99) {
        // Under Reduce Motion, cached hidden screens rest at opacity 1 to prevent blank peer
        // snaps; restart drill-fade from 0 over the settled underlay so the fade stays visible.
        opacity.set(0);
      }
      opacity.set(
        withTiming(1, fadeConfig, (finished) => {
          if (finished) {
            scheduleOnRN(onComplete, token);
          }
        }),
      );
      break;

    case 'fade-out':
      translateX.set(0);
      scrimOpacity.set(0);
      if (reducedMotion && !fastDuration) {
        opacity.set(0);
        scheduleOnRN(onComplete, token);
        break;
      }
      opacity.set(
        withTiming(0, fadeConfig, (finished) => {
          if (finished) {
            scheduleOnRN(onComplete, token);
          }
        }),
      );
      break;

    case 'push-in':
      scrimOpacity.set(0);
      if (reducedMotion) {
        translateX.set(0);
        opacity.set(
          withTiming(1, drillFadeTiming, (finished) => {
            if (finished) {
              scheduleOnRN(onComplete, token);
            }
          }),
        );
        break;
      }
      if (opacity.get() < 0.01) {
        translateX.set(safeWidth * rtlSign);
        opacity.set(1);
      } else {
        opacity.set(1);
      }
      translateX.set(
        withTiming(0, slideTiming, (finished) => {
          if (finished) {
            scheduleOnRN(onComplete, token);
          }
        }),
      );
      break;

    case 'push-underlay':
      opacity.set(1);
      if (reducedMotion) {
        translateX.set(0);
        scrimOpacity.set(0);
        break;
      }
      translateX.set(
        withTiming(-safeWidth * IOS_EDGE_BACK_UNDERLAY_PARALLAX * rtlSign, slideTiming),
      );
      scrimOpacity.set(withTiming(IOS_EDGE_BACK_MAX_SCRIM_OPACITY, slideTiming));
      break;

    case 'pop-out':
      scrimOpacity.set(0);
      if (reducedMotion) {
        translateX.set(0);
        opacity.set(
          withTiming(0, drillFadeTiming, (finished) => {
            if (finished) {
              scheduleOnRN(onComplete, token);
            }
          }),
        );
        break;
      }
      opacity.set(1);
      translateX.set(
        withTiming(safeWidth * rtlSign, slideTiming, (finished) => {
          if (finished) {
            scheduleOnRN(onComplete, token);
          }
        }),
      );
      break;

    case 'pop-underlay':
      if (reducedMotion) {
        opacity.set(1);
        translateX.set(0);
        scrimOpacity.set(0);
        break;
      }
      if (opacity.get() < 0.01) {
        translateX.set(-safeWidth * IOS_EDGE_BACK_UNDERLAY_PARALLAX * rtlSign);
        scrimOpacity.set(IOS_EDGE_BACK_MAX_SCRIM_OPACITY);
        opacity.set(1);
      } else {
        opacity.set(1);
      }
      translateX.set(withTiming(0, slideTiming));
      scrimOpacity.set(withTiming(0, slideTiming));
      break;
  }
}

const IosTabScreen = memo(function IosTabScreen({
  activityState,
  baseScreenStyle,
  dragOffset,
  isDraggingEdge,
  isEdgeForeground,
  isEdgeUnderlay,
  motion,
  onTransitionEnd,
  reducedMotion,
  render,
  rtlSign,
  safeWidth,
  scrimBaseStyle,
}: IosTabScreenProps) {
  const opacity = useSharedValue(isMotionInitiallyVisible(motion, reducedMotion) ? 1 : 0);
  const translateX = useSharedValue(0);
  const scrimOpacity = useSharedValue(0);
  const lastMotionKeyRef = useRef('');
  const motionKind = motion.kind;
  const motionToken = motion.token;
  const fastDuration = Boolean(motion.fastDuration);
  const showScrim =
    isEdgeUnderlay || motionKind === 'push-underlay' || motionKind === 'pop-underlay';
  const pointerEvents = activityState === 2 ? 'auto' : 'none';

  useLayoutEffect(() => {
    const sizeKey =
      motionKind === 'pop-out' || motionKind === 'push-underlay' ? String(safeWidth) : '';
    const motionKey = `${motionKind}:${motionToken}:${isEdgeUnderlay}:${reducedMotion}:${sizeKey}`;
    if (lastMotionKeyRef.current === motionKey) return;
    lastMotionKeyRef.current = motionKey;
    scheduleOnUI(
      startTabScreenMotion,
      motionKind,
      motionToken,
      fastDuration,
      reducedMotion,
      isEdgeUnderlay,
      safeWidth,
      rtlSign,
      opacity,
      translateX,
      scrimOpacity,
      onTransitionEnd,
    );
  }, [
    fastDuration,
    isEdgeUnderlay,
    motionKind,
    motionToken,
    onTransitionEnd,
    opacity,
    reducedMotion,
    rtlSign,
    safeWidth,
    scrimOpacity,
    translateX,
  ]);

  const screenAnimatedStyle = useAnimatedStyle(() => {
    let x = translateX.get();
    if (isEdgeForeground && isDraggingEdge.get() === 1) {
      x = dragOffset.get() * rtlSign;
    } else if (isEdgeUnderlay) {
      const progress = Math.min(1, Math.max(0, dragOffset.get() / safeWidth));
      x = -safeWidth * IOS_EDGE_BACK_UNDERLAY_PARALLAX * (1 - progress) * rtlSign;
    }
    return {
      opacity: opacity.get(),
      transform: [{ translateX: x }],
    };
  });

  const scrimAnimatedStyle = useAnimatedStyle(() => {
    if (isEdgeUnderlay) {
      const progress = Math.min(1, Math.max(0, dragOffset.get() / safeWidth));
      return {
        opacity: IOS_EDGE_BACK_MAX_SCRIM_OPACITY * (1 - progress),
      };
    }
    return {
      opacity: scrimOpacity.get(),
    };
  });

  return (
    <Screen
      activityState={activityState}
      enabled
      pointerEvents={pointerEvents}
      style={StyleSheet.absoluteFill}
    >
      <Animated.View
        className="relative flex-1 overflow-hidden"
        pointerEvents={pointerEvents}
        style={[baseScreenStyle, screenAnimatedStyle]}
      >
        {render?.()}
        {showScrim ? (
          <Animated.View pointerEvents="none" style={[scrimBaseStyle, scrimAnimatedStyle]} />
        ) : null}
      </Animated.View>
    </Screen>
  );
}, areIosTabScreenPropsEqual);

type IosTabEdgeBackSurfaceProps = {
  backgroundColor: string;
  children: ReactNode;
  clearReveal: (expectedEpoch: number) => void;
  commitEdgeBack: (expectedEpoch: number, expectedRevealKey: string | null) => void;
  dragOffset: SharedValue<number>;
  enabled: boolean;
  guardEpoch: number;
  isDraggingEdge: SharedValue<number>;
  isRTL: boolean;
  reducedMotion: boolean;
  revealRouteKey: string | null;
  rtlSign: number;
  safeWidth: number;
  startReveal: (expectedEpoch: number, key: string) => void;
};

/** Animate a previous tab when available or provide a short peek for local back actions. */
function IosTabEdgeBackSurface({
  backgroundColor,
  children,
  clearReveal,
  commitEdgeBack,
  dragOffset,
  enabled,
  guardEpoch,
  isDraggingEdge,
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
          isDraggingEdge.set(1);
          cancelAnimation(dragOffset);
          dragOffset.set(0);
          if (revealRouteKey != null) {
            scheduleOnRN(startReveal, guardEpoch, revealRouteKey);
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
                      scheduleOnRN(commitEdgeBack, guardEpoch, revealRouteKey);
                    }
                  },
                ),
              );
            } else {
              scheduleOnRN(commitEdgeBack, guardEpoch, revealRouteKey);
              if (dragOffset.get() !== 0) {
                dragOffset.set(
                  reducedMotion
                    ? 0
                    : withSpring(0, edgeBackSpring, (finished) => {
                        if (finished) {
                          isDraggingEdge.set(0);
                        }
                      }),
                );
              } else {
                isDraggingEdge.set(0);
              }
            }
            return;
          }

          if (reducedMotion) {
            dragOffset.set(0);
            isDraggingEdge.set(0);
            if (revealsUnderlay) {
              scheduleOnRN(clearReveal, guardEpoch);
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
                if (finished) {
                  isDraggingEdge.set(0);
                  if (revealsUnderlay) {
                    scheduleOnRN(clearReveal, guardEpoch);
                  }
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
      guardEpoch,
      isDraggingEdge,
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
  /** Returns `true` only when a tab-back navigation was actually dispatched. */
  onCommit: () => boolean | void;
  /** Visual transition for programmatic focus changes. Defaults to peer cross-fade. */
  transitionMode?: IosTabTransitionMode;
};

type DeckTransitionState = {
  trackedFocusedKey: string;
  edgeCommitted: EdgeCommitGuard | null;
  nextToken: number;
  active: ActiveTransition | null;
};

function resolveScreenMotion(
  routeKey: string,
  focusedKey: string,
  active: ActiveTransition | null,
): TabScreenMotion {
  if (!active) {
    return routeKey === focusedKey ? SETTLED_VISIBLE_MOTION : SETTLED_HIDDEN_MOTION;
  }

  const { enteringOnTop, fromKey, mode, toKey, token } = active;
  if (routeKey === toKey) {
    if (mode === 'push') return { kind: 'push-in', token };
    if (mode === 'pop') return { kind: 'pop-underlay', token };
    return enteringOnTop
      ? { kind: 'fade-in', token, fastDuration: mode === 'drill-fade' }
      : SETTLED_VISIBLE_MOTION;
  }

  if (fromKey !== null && routeKey === fromKey) {
    if (mode === 'push') return { kind: 'push-underlay', token };
    if (mode === 'pop') return { kind: 'pop-out', token };
    return enteringOnTop
      ? { kind: 'fade-hold', token }
      : { kind: 'fade-out', token, fastDuration: mode === 'drill-fade' };
  }

  return SETTLED_HIDDEN_MOTION;
}

export function IosTabDeck({
  routes,
  focusedKey,
  history,
  enabled,
  revealRouteKey,
  renderFor,
  onCommit,
  transitionMode = 'fade',
}: IosTabDeckProps) {
  const [backgroundColor, scrimColor] = useThemeColor(['background', 'constant-black']);
  const { width: windowWidth } = useWindowDimensions();
  const safeWidth = Math.max(1, windowWidth);
  const reducedMotion = useLiveReducedMotion({ pendingValue: 'native' });

  const isRTL = I18nManager.isRTL;
  const rtlSign = isRTL ? -1 : 1;

  const dragOffset = useSharedValue(0);
  const isDraggingEdge = useSharedValue(0);
  // Primitive epoch passed across Worklets instead of `history` array (SerializableArray clones
  // arrays across threads, which would break strict reference checks in scheduleOnRN callbacks).
  const [gestureGuard, setGestureGuard] = useState({
    focusedKey,
    history,
    revealRouteKey,
    epoch: 1,
  });
  let guardEpoch = gestureGuard.epoch;
  if (
    gestureGuard.focusedKey !== focusedKey ||
    gestureGuard.history !== history ||
    gestureGuard.revealRouteKey !== revealRouteKey
  ) {
    guardEpoch = gestureGuard.epoch + 1;
    setGestureGuard({ focusedKey, history, revealRouteKey, epoch: guardEpoch });
  }
  const latestFocusRef = useRef({ epoch: guardEpoch, focusedKey, history, revealRouteKey });
  useLayoutEffect(() => {
    latestFocusRef.current = { epoch: guardEpoch, focusedKey, history, revealRouteKey };
  }, [focusedKey, guardEpoch, history, revealRouteKey]);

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

  const [deckState, setDeckState] = useState<DeckTransitionState>(() => ({
    trackedFocusedKey: focusedKey,
    edgeCommitted: null,
    nextToken: 1,
    active: null,
  }));

  let activeTransition = deckState.active;
  if (deckState.trackedFocusedKey !== focusedKey) {
    const prevKey = deckState.trackedFocusedKey;
    const skipReplay =
      deckState.edgeCommitted?.fromKey === prevKey && deckState.edgeCommitted?.toKey === focusedKey;
    const fromIndex = routes.findIndex((route) => route.key === prevKey);
    const toIndex = routes.findIndex((route) => route.key === focusedKey);
    const isInstantDetach = transitionMode === 'instant';
    const shouldAnimate =
      !skipReplay &&
      !isInstantDetach &&
      fromIndex >= 0 &&
      toIndex >= 0 &&
      !(reducedMotion && transitionMode === 'fade');

    const resolvedMode: ActiveTransition['mode'] =
      reducedMotion && (transitionMode === 'push' || transitionMode === 'pop')
        ? 'drill-fade'
        : transitionMode === 'instant'
          ? 'fade'
          : transitionMode;

    activeTransition = shouldAnimate
      ? {
          token: deckState.nextToken,
          mode: resolvedMode,
          fromKey: prevKey,
          toKey: focusedKey,
          enteringOnTop: toIndex > fromIndex,
        }
      : null;

    setDeckState({
      trackedFocusedKey: focusedKey,
      edgeCommitted: null,
      nextToken: deckState.nextToken + 1,
      active: activeTransition,
    });
  }

  useLayoutEffect(() => {
    cancelAnimation(dragOffset);
    dragOffset.set(0);
    isDraggingEdge.set(0);
  }, [dragOffset, focusedKey, isDraggingEdge]);

  useEffect(() => {
    if (enabled) return;
    cancelAnimation(dragOffset);
    dragOffset.set(0);
    isDraggingEdge.set(0);
  }, [dragOffset, enabled, isDraggingEdge]);

  const startReveal = useCallback((expectedEpoch: number, key: string) => {
    const current = latestFocusRef.current;
    if (current.epoch !== expectedEpoch || current.revealRouteKey !== key) {
      return;
    }
    setDeckState((prev) => (prev.active ? { ...prev, active: null } : prev));
    setRevealedState({
      focusedKey: current.focusedKey,
      revealKey: key,
      history: current.history,
    });
  }, []);

  const clearReveal = useCallback((expectedEpoch: number) => {
    const current = latestFocusRef.current;
    if (current.epoch !== expectedEpoch) {
      return;
    }
    setRevealedState((prev) =>
      prev && prev.focusedKey === current.focusedKey && prev.history === current.history
        ? null
        : prev,
    );
  }, []);

  const commitEdgeBack = useCallback(
    (expectedEpoch: number, expectedRevealKey: string | null) => {
      const current = latestFocusRef.current;
      if (current.epoch !== expectedEpoch || current.revealRouteKey !== expectedRevealKey) {
        return;
      }
      const didCommitTabBack = onCommit() === true;
      setRevealedState((prev) =>
        prev && prev.focusedKey === current.focusedKey && prev.history === current.history
          ? null
          : prev,
      );
      if (didCommitTabBack && expectedRevealKey !== null) {
        setDeckState((prev) => ({
          ...prev,
          edgeCommitted: { fromKey: current.focusedKey, toKey: expectedRevealKey },
          active: null,
        }));
      }
    },
    [onCommit],
  );

  const handleTransitionEnd = useCallback((token: number) => {
    setDeckState((prev) => (prev.active?.token === token ? { ...prev, active: null } : prev));
  }, []);

  const isPushingIn = activeTransition?.mode === 'push' && activeTransition.toKey === focusedKey;
  const effectiveEdgeEnabled = enabled && !isPushingIn;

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
      enabled={effectiveEdgeEnabled}
      guardEpoch={guardEpoch}
      isDraggingEdge={isDraggingEdge}
      isRTL={isRTL}
      reducedMotion={reducedMotion}
      revealRouteKey={revealRouteKey}
      rtlSign={rtlSign}
      safeWidth={safeWidth}
      startReveal={startReveal}
    >
      <ScreenContainer enabled style={styles.screenContainer}>
        {routes.map((route) => {
          const isFocused = route.key === focusedKey;
          const isRevealed = revealedKey === route.key;
          const isExiting = activeTransition?.fromKey === route.key;
          const motion = resolveScreenMotion(route.key, focusedKey, activeTransition);
          return (
            <IosTabScreen
              activityState={isFocused ? 2 : isRevealed || isExiting ? 1 : 0}
              baseScreenStyle={baseScreenStyle}
              dragOffset={dragOffset}
              isDraggingEdge={isDraggingEdge}
              isEdgeForeground={isFocused && effectiveEdgeEnabled}
              isEdgeUnderlay={isRevealed}
              key={route.key}
              motion={motion}
              onTransitionEnd={handleTransitionEnd}
              reducedMotion={reducedMotion}
              render={renderFor(route.key)}
              route={route}
              rtlSign={rtlSign}
              safeWidth={safeWidth}
              scrimBaseStyle={scrimBaseStyle}
            />
          );
        })}
      </ScreenContainer>
    </IosTabEdgeBackSurface>
  );
}

const styles = StyleSheet.create({
  screenContainer: { flex: 1 },
});
