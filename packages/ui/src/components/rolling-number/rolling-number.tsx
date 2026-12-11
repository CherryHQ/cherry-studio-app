import { useLayoutEffect, useState } from 'react';
import { type StyleProp, Text, type TextStyle, View } from 'react-native';
import Animated, {
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';

import { duration, easing, spring } from '../../motion';
import { useLiveReducedMotion } from '../../motion-preferences';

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
  if (roll.current !== text) {
    setRoll({
      current: text,
      previous: roll.current,
      direction: reducedMotion ? 0 : getDirection(roll.current, text),
    });
  } else if (reducedMotion && roll.direction !== 0) {
    setRoll({ current: text, previous: '', direction: 0 });
  }

  return (
    <View accessible accessibilityLabel={text} className="overflow-hidden" testID={testID}>
      {roll.direction !== 0 && (
        <NumberLine
          className={className}
          direction={roll.direction}
          isCurrent={false}
          key={roll.previous}
          style={style}
          value={roll.previous}
        />
      )}
      <NumberLine
        className={className}
        direction={roll.direction}
        isCurrent
        key={roll.current}
        style={style}
        value={roll.current}
      />
    </View>
  );
}

function NumberLine({
  className,
  direction,
  isCurrent,
  style,
  value,
}: Omit<RollingNumberProps, 'testID'> & { direction: number; isCurrent: boolean }) {
  const offset = direction * ROLL_DISTANCE;
  const translateY = useSharedValue(offset);
  const opacity = useSharedValue(direction === 0 ? 1 : 0);

  useLayoutEffect(() => {
    const targetY = isCurrent ? 0 : -offset;
    const targetOpacity = isCurrent ? 1 : 0;
    translateY.set(direction === 0 ? targetY : withSpring(targetY, ROLL_SPRING));
    opacity.set(direction === 0 ? targetOpacity : withTiming(targetOpacity, FADE_TIMING));
  }, [direction, isCurrent, offset, opacity, translateY]);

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
