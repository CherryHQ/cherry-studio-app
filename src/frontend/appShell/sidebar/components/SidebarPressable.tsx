import type { ComponentProps } from 'react';
import type { StyleProp, ViewStyle } from 'react-native';
import { Pressable } from 'react-native-gesture-handler';
import { useResolveClassNames } from 'uniwind';

type SidebarPressableProps = Omit<ComponentProps<typeof Pressable>, 'style'> & {
  className?: string;
  pressedClassName?: string;
  disabledOpacity?: number;
  style?: StyleProp<ViewStyle>;
};

/** Keep sidebar taps in the drawer pan's gesture arena so a drag cancels the tap. */
export function SidebarPressable({
  children,
  className = '',
  disabled,
  disabledOpacity = typeof children === 'function' ? 1 : 0.4,
  pressedClassName = typeof children === 'function' ? '' : 'opacity-60',
  style,
  ...props
}: SidebarPressableProps) {
  // Gesture Handler needs resolved styles. Render-function rows own their own feedback.
  const baseStyle = useResolveClassNames(className);
  const pressedStyle = useResolveClassNames(pressedClassName);
  return (
    <Pressable
      {...props}
      disabled={disabled}
      style={({ pressed }) => [
        baseStyle,
        style,
        disabled ? { opacity: disabledOpacity } : pressed && pressedStyle,
      ]}
    >
      {children}
    </Pressable>
  );
}
