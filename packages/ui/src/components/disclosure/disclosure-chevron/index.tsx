import ChevronDownIcon from '@cherrystudio/app-icons/icons/chevron-down';
import ChevronRightIcon from '@cherrystudio/app-icons/icons/chevron-right';
import { useEffect, useLayoutEffect, useRef } from 'react';
import Animated, {
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';

import { useLiveReducedMotion } from '../../../motion-preferences';
import { duration, easing, spring } from '../../../motion/tokens';

const disclosureIconMotion = {
  duration: duration.fast,
  easing: easing.settle,
  reduceMotion: ReduceMotion.System,
} as const;

export function DisclosureChevron({
  expanded,
  className = 'size-4 shrink-0 text-muted-foreground',
}: {
  expanded: boolean;
  className?: string;
}) {
  const rotation = useSharedValue(expanded ? 90 : 0);
  const previousExpanded = useRef(expanded);

  useEffect(() => {
    if (previousExpanded.current === expanded) return;
    previousExpanded.current = expanded;
    rotation.set(withTiming(expanded ? 90 : 0, disclosureIconMotion));
  }, [expanded, rotation]);

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ rotate: `${rotation.get()}deg` }],
  }));

  return (
    <Animated.View pointerEvents="none" style={animatedStyle}>
      <ChevronRightIcon className={className} />
    </Animated.View>
  );
}

export function PanelChevron({ expanded }: { expanded: boolean }) {
  const reducedMotion = useLiveReducedMotion();
  const angle = expanded ? 180 : 0;
  const rotation = useSharedValue(angle);

  useLayoutEffect(() => {
    rotation.set(
      reducedMotion
        ? angle
        : withSpring(angle, { ...spring.tactile, reduceMotion: ReduceMotion.Never }),
    );
  }, [angle, reducedMotion, rotation]);

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ rotate: `${rotation.get()}deg` }],
  }));
  return (
    <Animated.View pointerEvents="none" style={animatedStyle}>
      <ChevronDownIcon className="size-4 text-muted-foreground" />
    </Animated.View>
  );
}
