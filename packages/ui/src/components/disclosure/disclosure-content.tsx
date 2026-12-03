import { type ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { type LayoutChangeEvent, type StyleProp, type ViewStyle, View } from 'react-native';
import Animated, {
  cancelAnimation,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withTiming,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { duration, easing } from '../../motion';

const heightTiming = { duration: duration.base, easing: easing.settle };
const openOpacityTiming = { duration: duration.fast - 40, easing: easing.settle };
const closeOpacityTiming = { duration: duration.instant, easing: easing.settle };

export type DisclosureContentProps = {
  animateOnMount?: boolean;
  children?: ReactNode;
  onAnimatingChange?: (animating: boolean) => void;
  onClosed?: () => void;
  style?: StyleProp<ViewStyle>;
  testID?: string;
};

/** Measure only mounted content. A reversal retargets the clip from its current height. */
export function DisclosureContent({
  animateOnMount = true,
  children,
  onAnimatingChange,
  onClosed,
  style,
  testID,
}: DisclosureContentProps) {
  const expanded = children !== null && children !== undefined && children !== false;
  // Keep the outgoing frame in state until the collapse finishes; render the live children on reopen.
  const [retained, setRetained] = useState<ReactNode>(() => (expanded ? children : null));
  if (expanded && retained !== children) setRetained(children);
  const displayed = expanded ? children : retained;
  const mounted = displayed !== null && displayed !== undefined && displayed !== false;
  const [measured, setMeasured] = useState(0);
  const [awaitingInitialOpen, setAwaitingInitialOpen] = useState(() => !animateOnMount && expanded);
  if (awaitingInitialOpen && (!expanded || measured > 0)) {
    setAwaitingInitialOpen(false);
  }
  const height = useSharedValue(0);
  const opacity = useSharedValue(awaitingInitialOpen ? 1 : 0);
  const reduced = useReducedMotion();
  const hasStartedOpenRef = useRef(false);
  const shouldSkipInitialOpenRef = useRef(awaitingInitialOpen);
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

  const targetHeight = expanded ? measured : 0;

  useLayoutEffect(() => {
    let current = true;
    const finishOpen = () => {
      if (!current) return;
      setAnimating(false);
    };
    const finishClose = () => {
      if (!current) return;
      setRetained(null);
      setMeasured(0);
      setAnimating(false);
      onClosedRef.current?.();
    };

    if (!mounted) {
      setAnimating(false);
      return;
    }
    if (!expanded) {
      hasStartedOpenRef.current = false;
      shouldSkipInitialOpenRef.current = false;
    }

    if (expanded) {
      if (targetHeight <= 0) {
        setAnimating(false);
        return;
      }
      if (reduced || shouldSkipInitialOpenRef.current) {
        shouldSkipInitialOpenRef.current = false;
        opacity.set(1);
        height.set(targetHeight);
        setAnimating(false);
      } else {
        setAnimating(true);
        // A new measurement retargets the clip without restarting the fade.
        if (!hasStartedOpenRef.current) {
          cancelAnimation(opacity);
          opacity.set(withDelay(50, withTiming(1, openOpacityTiming)));
        }
        height.set(
          withTiming(targetHeight, heightTiming, (finished) => {
            if (finished) scheduleOnRN(finishOpen);
          }),
        );
      }
      hasStartedOpenRef.current = true;
    } else if (reduced) {
      opacity.set(0);
      height.set(0);
      finishClose();
    } else {
      setAnimating(true);
      opacity.set(withTiming(0, closeOpacityTiming));
      height.set(
        withTiming(0, heightTiming, (finished) => {
          if (finished) scheduleOnRN(finishClose);
        }),
      );
    }

    return () => {
      current = false;
    };
  }, [expanded, height, mounted, opacity, reduced, setAnimating, targetHeight]);

  const clip = useAnimatedStyle(() => ({ height: height.value, opacity: opacity.value }));
  const measure = useCallback(
    (event: LayoutChangeEvent) => {
      const next = Math.ceil(event.nativeEvent.layout.height);
      if (shouldSkipInitialOpenRef.current && next > 0) {
        height.set(next);
        opacity.set(1);
      }
      setMeasured((previous) => (Math.abs(previous - next) <= 1 ? previous : next));
    },
    [height, opacity],
  );

  return (
    <Animated.View
      accessibilityElementsHidden={!expanded}
      className="overflow-hidden"
      importantForAccessibility={expanded ? 'auto' : 'no-hide-descendants'}
      pointerEvents={expanded ? 'auto' : 'none'}
      style={awaitingInitialOpen ? undefined : clip}
      testID={testID}
    >
      {mounted ? (
        <View
          className={awaitingInitialOpen ? undefined : 'absolute top-0 right-0 left-0'}
          onLayout={measure}
          style={style}
        >
          {displayed}
        </View>
      ) : null}
    </Animated.View>
  );
}
