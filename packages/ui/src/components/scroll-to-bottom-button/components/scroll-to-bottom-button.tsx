import ArrowDownIcon from '@cherrystudio/app-icons/icons/arrow-down';
import { Pressable, StyleSheet } from 'react-native';
import Animated, {
  ReduceMotion,
  type SharedValue,
  useAnimatedStyle,
  withTiming,
} from 'react-native-reanimated';
import { useResolveClassNames } from 'uniwind';

import { duration, easing } from '../../../motion';
import { BackgroundPressExclusion } from '../../background-press/background-press';
import { useTactilePress } from '../../button/use-tactile-press';
import { SurfaceFrame } from '../../surface/surface-frame/surface-frame';

export const scrollToBottomButtonSize = 36;
const SURFACE_CLASS_NAME = 'border border-border bg-card';
const visibilityMotion = {
  duration: duration.fast,
  easing: easing.settle,
  reduceMotion: ReduceMotion.System,
} as const;

export type ScrollToBottomButtonProps = {
  accessibilityLabel: string;
  alignment?: 'center' | 'end';
  bottomAccessoryHeight?: SharedValue<number>;
  gap: number;
  isAtBottom: boolean;
  onPress: () => void;
};

export function ScrollToBottomButton({
  accessibilityLabel,
  alignment = 'center',
  bottomAccessoryHeight,
  gap,
  isAtBottom,
  onPress,
}: ScrollToBottomButtonProps) {
  const surfaceTokens = useResolveClassNames(SURFACE_CLASS_NAME);
  const surfaceStyle = [
    styles.surface,
    { borderColor: surfaceTokens.borderColor, borderWidth: surfaceTokens.borderWidth },
  ];
  const { animatedStyle, handlePressIn, handlePressOut } = useTactilePress({
    disabled: isAtBottom,
  });

  const wrapStyle = useAnimatedStyle(
    () => ({ transform: [{ translateY: -((bottomAccessoryHeight?.get() ?? 0) + gap) }] }),
    [bottomAccessoryHeight, gap],
  );
  const containerStyle = useAnimatedStyle(
    () => ({
      opacity: withTiming(isAtBottom ? 0 : 1, visibilityMotion),
      transform: [{ scale: withTiming(isAtBottom ? 0.9 : 1, visibilityMotion) }],
    }),
    [isAtBottom],
  );

  return (
    <Animated.View
      pointerEvents="box-none"
      style={[alignment === 'end' ? styles.wrapEnd : styles.wrap, wrapStyle]}
    >
      <Animated.View
        accessibilityElementsHidden={isAtBottom}
        importantForAccessibility={isAtBottom ? 'no-hide-descendants' : 'auto'}
        pointerEvents={isAtBottom ? 'none' : 'auto'}
        style={containerStyle}
      >
        <BackgroundPressExclusion>
          <Pressable
            accessibilityLabel={accessibilityLabel}
            accessibilityRole="button"
            className="rounded-full active:opacity-80"
            hitSlop={8}
            onPress={onPress}
            onPressIn={handlePressIn}
            onPressOut={handlePressOut}
          >
            <Animated.View className="rounded-full shadow-sm" style={animatedStyle}>
              <SurfaceFrame
                className={SURFACE_CLASS_NAME}
                cornerRadius={scrollToBottomButtonSize / 2}
                interactive
                style={surfaceStyle}
              >
                <ArrowDownIcon className="size-4.5 text-foreground" />
              </SurfaceFrame>
            </Animated.View>
          </Pressable>
        </BackgroundPressExclusion>
      </Animated.View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  surface: {
    alignItems: 'center',
    height: scrollToBottomButtonSize,
    justifyContent: 'center',
    width: scrollToBottomButtonSize,
  },
  wrap: {
    alignItems: 'center',
    bottom: 0,
    left: 0,
    position: 'absolute',
    right: 0,
  },
  wrapEnd: {
    alignItems: 'flex-end',
    bottom: 0,
    left: 0,
    paddingHorizontal: 16,
    position: 'absolute',
    right: 0,
  },
});
