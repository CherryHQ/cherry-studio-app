import {
  memo,
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { type LayoutChangeEvent, type StyleProp, type ViewStyle, View } from 'react-native';
import Animated, {
  cancelAnimation,
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withTiming,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { useLiveReducedMotion } from '../../../motion-preferences';
import { duration, easing } from '../../../motion/tokens';

// The live preference gates both directions, including changes during a transition.
const timing = { easing: easing.settle, reduceMotion: ReduceMotion.Never };
const heightTiming = { ...timing, duration: duration.base };
const openOpacityTiming = { ...timing, duration: duration.fast - 40 };
const closeOpacityTiming = { ...timing, duration: duration.instant };

export type DisclosureContentProps = {
  animateOnMount?: boolean;
  children?: ReactNode;
  contentClassName?: string;
  onAnimatingChange?: (animating: boolean) => void;
  onClosed?: () => void;
  style?: StyleProp<ViewStyle>;
  testID?: string;
};

// Keep the last committed subtree in place while its outer clip collapses.
const DisclosureBody = memo(
  function DisclosureBody({ children }: { children?: ReactNode; expanded: boolean }) {
    return children;
  },
  (previous, next) => !next.expanded || Object.is(previous.children, next.children),
);

/** Measure only mounted content. A reversal retargets the clip from its current height. */
export function DisclosureContent(props: DisclosureContentProps) {
  const expanded =
    props.children !== null && props.children !== undefined && props.children !== false;
  const [everExpanded, setEverExpanded] = useState(expanded);
  const [mountedExpanded] = useState(expanded);
  if (expanded && !everExpanded) setEverExpanded(true);
  if (!everExpanded) {
    return (
      <View
        accessibilityElementsHidden
        className="h-0 overflow-hidden opacity-0"
        importantForAccessibility="no-hide-descendants"
        pointerEvents="none"
        testID={props.testID}
      />
    );
  }

  return (
    <ActiveDisclosureContent
      {...props}
      animateOnMount={mountedExpanded ? props.animateOnMount : true}
    />
  );
}

function ActiveDisclosureContent({
  animateOnMount = true,
  children,
  contentClassName,
  onAnimatingChange,
  onClosed,
  style,
  testID,
}: DisclosureContentProps) {
  const expanded = children !== null && children !== undefined && children !== false;
  const [mounted, setMounted] = useState(expanded);
  if (expanded && !mounted) setMounted(true);
  const [measured, setMeasured] = useState(0);
  // Settled open renders in normal flow (`height: 'auto'`, non-absolute child) so nested
  // disclosures and streaming content grow without clipping or cascading height restarts.
  const [isSettledOpen, setIsSettledOpen] = useState(() => !animateOnMount && expanded);
  if (!expanded && isSettledOpen) {
    setIsSettledOpen(false);
  }
  const height = useSharedValue(0);
  const opacity = useSharedValue(isSettledOpen ? 1 : 0);
  const isHeightControlled = useSharedValue(!isSettledOpen);
  const reduced = useLiveReducedMotion();
  const hasStartedOpenRef = useRef(isSettledOpen);
  const measuredRef = useRef(0);
  const wasSettledOpenRef = useRef(isSettledOpen);
  const animatingRef = useRef(false);
  const onAnimatingChangeRef = useRef(onAnimatingChange);
  const onClosedRef = useRef(onClosed);
  useLayoutEffect(() => {
    onAnimatingChangeRef.current = onAnimatingChange;
    onClosedRef.current = onClosed;
  }, [onAnimatingChange, onClosed]);
  const setAnimating = useCallback((next: boolean) => {
    if (animatingRef.current === next) return;
    animatingRef.current = next;
    onAnimatingChangeRef.current?.(next);
  }, []);
  useEffect(() => () => setAnimating(false), [setAnimating]);

  // Measure unconstrained natural height only while actively opening from a clipped state.
  // Keeping settled open and closing in normal flow prevents 1-frame 0px collapses on Fabric.
  const isMeasuringOpen = expanded && !isSettledOpen;

  useLayoutEffect(() => {
    let current = true;
    const finishOpen = () => {
      if (!current) return;
      setIsSettledOpen(true);
      setAnimating(false);
    };
    const finishClose = () => {
      if (!current) return;
      measuredRef.current = 0;
      setMounted(false);
      setMeasured(0);
      setAnimating(false);
      onClosedRef.current?.();
    };

    if (!mounted) {
      isHeightControlled.set(true);
      height.set(0);
      opacity.set(0);
      wasSettledOpenRef.current = false;
      setAnimating(false);
      return;
    }

    if (expanded) {
      if (isSettledOpen) {
        // Runs after React committed removing `position: 'absolute'`, so releasing height to
        // `'auto'` preserves the measured height without a 1-frame collapse.
        isHeightControlled.set(false);
        opacity.set(1);
        hasStartedOpenRef.current = true;
        wasSettledOpenRef.current = true;
        setAnimating(false);
        return;
      }
      const targetHeight = measured > 0 ? measured : measuredRef.current;
      if (targetHeight <= 0) {
        setAnimating(false);
        return;
      }
      if (reduced) {
        opacity.set(1);
        height.set(targetHeight);
        finishOpen();
      } else {
        isHeightControlled.set(true);
        setAnimating(true);
        // A new measurement retargets the clip without restarting the fade.
        if (!hasStartedOpenRef.current) {
          cancelAnimation(opacity);
          opacity.set(withDelay(50, withTiming(1, openOpacityTiming), ReduceMotion.Never));
        }
        height.set(
          withTiming(targetHeight, heightTiming, (finished) => {
            if (finished) scheduleOnRN(finishOpen);
          }),
        );
      }
      hasStartedOpenRef.current = true;
      wasSettledOpenRef.current = false;
    } else {
      hasStartedOpenRef.current = false;
      const startHeight = wasSettledOpenRef.current ? measuredRef.current : undefined;
      wasSettledOpenRef.current = false;
      if (reduced) {
        isHeightControlled.set(true);
        opacity.set(0);
        height.set(0);
        finishClose();
      } else {
        if (startHeight !== undefined) {
          height.set(startHeight);
        }
        isHeightControlled.set(true);
        setAnimating(true);
        opacity.set(withTiming(0, closeOpacityTiming));
        height.set(
          withTiming(0, heightTiming, (finished) => {
            if (finished) scheduleOnRN(finishClose);
          }),
        );
      }
    }

    return () => {
      current = false;
    };
  }, [
    expanded,
    height,
    isHeightControlled,
    isSettledOpen,
    measured,
    mounted,
    opacity,
    reduced,
    setAnimating,
  ]);

  const clip = useAnimatedStyle(() => ({
    height: isHeightControlled.get() ? height.get() : 'auto',
    opacity: opacity.get(),
  }));
  const measure = useCallback(
    (event: LayoutChangeEvent) => {
      const next = Math.ceil(event.nativeEvent.layout.height);
      measuredRef.current = next;
      if (isMeasuringOpen) {
        setMeasured((previous) => (Math.abs(previous - next) <= 1 ? previous : next));
      }
    },
    [isMeasuringOpen],
  );

  return (
    <Animated.View
      accessibilityElementsHidden={!expanded}
      className="overflow-hidden"
      importantForAccessibility={expanded ? 'auto' : 'no-hide-descendants'}
      pointerEvents={expanded ? 'auto' : 'none'}
      style={clip}
      testID={testID}
    >
      {mounted ? (
        <View
          className={
            [contentClassName, isMeasuringOpen && 'absolute top-0 right-0 left-0']
              .filter(Boolean)
              .join(' ') || undefined
          }
          onLayout={measure}
          style={style}
        >
          <DisclosureBody expanded={expanded}>{children}</DisclosureBody>
        </View>
      ) : null}
    </Animated.View>
  );
}
