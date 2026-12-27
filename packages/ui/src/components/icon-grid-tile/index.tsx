import { type ReactNode, useLayoutEffect, useRef } from 'react';
import { Pressable } from 'react-native';
import Animated from 'react-native-reanimated';

import { haptics } from '../../haptics';
import { useTactilePress } from '../button/use-tactile-press';

type IconGridTileProps<TValue extends string> = {
  accessibilityLabel: string;
  children: ReactNode;
  className: string;
  onPressItem: (value: TValue, selected: boolean) => void;
  selected: boolean;
  testID?: string;
  value: TValue;
};

/** A recycled column slot must never carry a pressed scale over to the next item. */
export function IconGridTile<TValue extends string>({
  accessibilityLabel,
  children,
  className,
  onPressItem,
  selected,
  testID,
  value,
}: IconGridTileProps<TValue>) {
  const { animatedStyle, handlePressIn, handlePressOut, scale } = useTactilePress();
  const previous = useRef(value);

  useLayoutEffect(() => {
    if (previous.current !== value) {
      previous.current = value;
      handlePressOut();
      scale.set(1);
    }
  }, [handlePressOut, scale, value]);

  return (
    <Pressable
      accessibilityLabel={accessibilityLabel}
      accessibilityRole="radio"
      accessibilityState={{ selected }}
      className={className}
      onPress={() => {
        haptics.selection();
        onPressItem(value, selected);
      }}
      onPressIn={handlePressIn}
      onPressOut={handlePressOut}
      testID={testID ? `${testID}-item-${value}` : undefined}
    >
      <Animated.View className="w-full items-center gap-1.5" style={animatedStyle}>
        {children}
      </Animated.View>
    </Pressable>
  );
}
