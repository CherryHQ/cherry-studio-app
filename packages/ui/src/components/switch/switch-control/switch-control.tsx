import { useLayoutEffect, useRef } from 'react';
import { I18nManager, Pressable, View } from 'react-native';
import Animated, {
  cancelAnimation,
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from 'react-native-reanimated';

import { spring } from '../../../motion';
import { useLiveReducedMotion } from '../../../motion-preferences';
import { cn } from '../../../utils';
import type { SwitchSize } from '../switch.types';
import type { SwitchControlProps } from './switch-control.types';

const sizeStyles: Record<SwitchSize, { root: string; thumb: string; thumbTravel: number }> = {
  default: { root: 'h-6 w-11', thumb: 'size-5', thumbTravel: 20 },
  lg: { root: 'h-7 w-12', thumb: 'size-6', thumbTravel: 20 },
  sm: { root: 'h-5 w-9', thumb: 'size-4', thumbTravel: 16 },
};

// Android and Web use Cherry-owned geometry and colors. The public switch or
// setting row owns the touch target; this control also supports standalone use.
export function SwitchControl({
  accessibilityElementsHidden,
  accessibilityLabel,
  disabled = false,
  importantForAccessibility,
  onValueChange,
  pointerEvents,
  recyclingKey,
  size = 'default',
  style,
  testID,
  value,
}: SwitchControlProps) {
  const { root, thumb, thumbTravel } = sizeStyles[size];
  const target = value ? thumbTravel * (I18nManager.isRTL ? -1 : 1) : 0;
  const reduced = useLiveReducedMotion();
  const position = useSharedValue(target);
  const previousRef = useRef({ recyclingKey, target });
  useLayoutEffect(() => {
    const isRecycled = previousRef.current.recyclingKey !== recyclingKey;
    const hasTargetChanged = previousRef.current.target !== target;
    previousRef.current = { recyclingKey, target };
    if (reduced || isRecycled) {
      cancelAnimation(position);
      position.set(target);
    } else if (hasTargetChanged) {
      position.set(withSpring(target, { ...spring.tactile, reduceMotion: ReduceMotion.Never }));
    }
  }, [position, recyclingKey, reduced, target]);
  const thumbStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: reduced ? target : position.get() }],
  }));

  return (
    <Pressable
      accessibilityElementsHidden={accessibilityElementsHidden}
      accessibilityLabel={accessibilityLabel}
      accessibilityRole="switch"
      accessibilityState={{ checked: value, disabled }}
      className={cn(
        'items-start justify-center rounded-full p-0.5',
        root,
        value ? 'bg-control-active' : 'bg-border-selected',
        disabled && 'opacity-40',
      )}
      disabled={disabled}
      hitSlop={8}
      importantForAccessibility={importantForAccessibility}
      onPress={onValueChange ? () => onValueChange(!value) : undefined}
      pointerEvents={pointerEvents}
      style={style}
      testID={testID}
    >
      <Animated.View
        className={cn('rounded-full bg-constant-black/30 p-px', thumb)}
        style={thumbStyle}
      >
        <View className="flex-1 rounded-full bg-constant-white" />
      </Animated.View>
    </Pressable>
  );
}
