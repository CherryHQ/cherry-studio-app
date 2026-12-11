import type { ReactNode } from 'react';
import { Pressable, type PressableProps, type StyleProp, type ViewStyle } from 'react-native';
import Animated from 'react-native-reanimated';

import { useTactilePress } from '../button/use-tactile-press';

export type TactilePressableProps = PressableProps & {
  scaleTo?: number;
  contentClassName?: string;
  contentStyle?: StyleProp<ViewStyle>;
};

export function TactilePressable({
  children,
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
    <Animated.View className={contentClassName} style={[contentStyle, animatedStyle]}>
      {content}
    </Animated.View>
  );

  return (
    // Keep the native press target outside the scaled surface so Android hitSlop can extend it.
    <Pressable
      {...props}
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
