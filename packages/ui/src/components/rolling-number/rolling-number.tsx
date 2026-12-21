import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { type StyleProp, Text, type TextStyle, View } from 'react-native';
import Animated, {
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { useLiveReducedMotion } from '../../motion-preferences';
import { duration, easing, spring } from '../../motion/tokens';

export type RollingNumberProps = {
  value: number | string;
  className?: string;
  style?: StyleProp<TextStyle>;
  testID?: string;
};

const ROLL_DISTANCE = 8;
const ROLL_SPRING = { ...spring.tactile, reduceMotion: ReduceMotion.Never };
const FADE_TIMING = {
  duration: duration.fast,
  easing: easing.settle,
  reduceMotion: ReduceMotion.Never,
};
const NUMBER_STYLE: TextStyle = { fontVariant: ['tabular-nums'] };

function getDirection(from: string, to: string) {
  const previous = from.trim() ? Number(from) : NaN;
  const next = to.trim() ? Number(to) : NaN;
  return Number.isFinite(previous) && Number.isFinite(next) ? Math.sign(next - previous) : 0;
}

/** Rolls changed numbers in their direction of travel inside a single text line. */
export function RollingNumber({ value, className, style, testID }: RollingNumberProps) {
  const reducedMotion = useLiveReducedMotion();
  const text = String(value);
  const [roll, setRoll] = useState({ current: text, previous: '', direction: 0 });
  const clearPrevious = useCallback(() => {
    setRoll((current) => ({ ...current, previous: '' }));
  }, []);

  if (roll.current !== text) {
    const direction = reducedMotion ? 0 : getDirection(roll.current, text);
    setRoll({ current: text, previous: direction === 0 ? '' : roll.current, direction });
  } else if (reducedMotion && roll.direction !== 0) {
    setRoll({ current: text, previous: '', direction: 0 });
  }

  const lineProps = { className, direction: roll.direction, reducedMotion, style };
  return (
    <View accessible accessibilityLabel={text} className="overflow-hidden" testID={testID}>
      {roll.previous !== '' && (
        <NumberLine
          {...lineProps}
          key={roll.previous}
          onExit={clearPrevious}
          value={roll.previous}
        />
      )}
      <NumberLine {...lineProps} key={roll.current} value={roll.current} />
    </View>
  );
}

function NumberLine({
  className,
  direction,
  onExit,
  reducedMotion,
  style,
  value,
}: Omit<RollingNumberProps, 'testID'> & {
  direction: number;
  onExit?: () => void;
  reducedMotion: boolean;
}) {
  const isCurrent = !onExit;
  const generationRef = useRef(0);
  const offset = reducedMotion ? 0 : direction * ROLL_DISTANCE;
  const translateY = useSharedValue(offset);
  const opacity = useSharedValue(offset === 0 ? 1 : 0);

  useLayoutEffect(() => {
    if (offset === 0) {
      translateY.set(0);
      opacity.set(1);
      return;
    }
    translateY.set(withSpring(isCurrent ? 0 : -offset, ROLL_SPRING));
    if (isCurrent) {
      opacity.set(withTiming(1, FADE_TIMING));
      return;
    }

    const generation = generationRef.current;
    const finishExit = () => {
      if (generationRef.current === generation) onExit();
    };
    opacity.set(
      withTiming(0, FADE_TIMING, (finished) => {
        if (finished) scheduleOnRN(finishExit);
      }),
    );
    return () => {
      generationRef.current += 1;
    };
  }, [isCurrent, offset, onExit, opacity, translateY]);

  const animatedStyle = useAnimatedStyle(() => ({
    opacity: opacity.get(),
    transform: [{ translateY: translateY.get() }],
  }));

  return (
    <Animated.View
      accessibilityElementsHidden
      className={isCurrent ? undefined : 'absolute inset-x-0 top-0'}
      importantForAccessibility="no-hide-descendants"
      pointerEvents="none"
      style={animatedStyle}
    >
      <Text className={className} numberOfLines={1} style={[style, NUMBER_STYLE]}>
        {value}
      </Text>
    </Animated.View>
  );
}
