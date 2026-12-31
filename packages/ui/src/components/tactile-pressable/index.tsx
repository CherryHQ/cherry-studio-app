import type { ReactNode } from 'react';
import { Pressable, type PressableProps, type StyleProp, View, type ViewStyle } from 'react-native';
import Animated from 'react-native-reanimated';

import { cn } from '../../utils/cn';
import { useTactilePress } from '../button/use-tactile-press';

export type TactilePressableProps = PressableProps & {
  scaleTo?: number;
  contentClassName?: string;
  contentStyle?: StyleProp<ViewStyle>;
};

export function TactilePressable({
  children,
  className,
  contentClassName,
  contentStyle,
  disabled,
  onPressIn,
  onPressOut,
  scaleTo,
  ...props
}: TactilePressableProps) {
  const { animatedStyle, handlePressIn, handlePressOut } = useTactilePress({ disabled, scaleTo });
  const renderContent = (content: ReactNode) => (
    <Animated.View style={animatedStyle}>
      <View className={contentClassName} style={contentStyle}>
        {content}
      </View>
    </Animated.View>
  );

  return (
    // Keep the native press target outside the scaled surface so Android hitSlop can extend it.
    <Pressable
      {...props}
      className={cn(!disabled && typeof children !== 'function' && 'active:opacity-80', className)}
      disabled={disabled}
      onPressIn={(event) => {
        handlePressIn();
        onPressIn?.(event);
      }}
      onPressOut={(event) => {
        handlePressOut();
        onPressOut?.(event);
      }}
    >
      {typeof children === 'function'
        ? (state) => renderContent(children(state))
        : renderContent(children)}
    </Pressable>
  );
}

export { useTactilePress, useTactilePressScale } from '../button/use-tactile-press';
