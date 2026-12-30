import {
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { I18nManager, StyleSheet, useWindowDimensions } from 'react-native';
import { cancelAnimation, useSharedValue } from 'react-native-reanimated';
import { ScreenContainer } from 'react-native-screens';

import { useNativeLiquidGlass } from '../../../materials/use-glass-capabilities';
import { useLiveReducedMotion } from '../../../motion-preferences';
import { useCommittedCallback } from '../../../utils/use-committed-callback';
import { useThemeColor } from '../../../utils/use-theme-color';
import { IosTabEdgeBackSurface } from '../ios-tab-edge-back-surface';
import {
  type ActiveTransition,
  type IosTabRoute,
  IosTabScreen,
  type IosTabTransitionMode,
  resolveScreenMotion,
} from '../ios-tab-screen';

export type { IosTabTransitionMode } from '../ios-tab-screen';

type EdgeCommitGuard = {
  readonly fromKey: string;
  readonly toKey: string;
};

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
  const usesNativeLiquidGlass = useNativeLiquidGlass();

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
    const mode =
      reducedMotion && (transitionMode === 'push' || transitionMode === 'pop')
        ? 'drill-fade'
        : transitionMode;
    // UIKit can drop glass for the entire visit if a screen attaches under a fading ancestor.
    // Snap only opacity transitions on glass. Keep slide and interactive back gestures intact.
    const shouldAnimate =
      !skipReplay &&
      fromIndex >= 0 &&
      toIndex >= 0 &&
      mode !== 'instant' &&
      !(reducedMotion && mode === 'fade') &&
      !(usesNativeLiquidGlass && (mode === 'fade' || mode === 'drill-fade'));

    activeTransition = shouldAnimate
      ? {
          token: deckState.nextToken,
          mode,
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

  // The recognizer outlives individual route descriptors. Resolve onCommit from
  // the latest committed deck only after checking the gesture's original epoch.
  const commitEdgeBack = useCommittedCallback(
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
              hasNativeGlass={usesNativeLiquidGlass}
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
