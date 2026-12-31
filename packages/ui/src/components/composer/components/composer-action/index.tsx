import { useTactilePress } from '@ui/components/button/use-tactile-press';
import type { ComposerActionProps } from '@ui/components/composer/composer.types';
import { actionHitSlop, actionStyle } from '@ui/components/composer/utils/composer-layout';
import { pressMotion } from '@ui/motion/tokens';
import { Pressable, View } from 'react-native';
import Animated from 'react-native-reanimated';

/**
 * A toolbar button rendered as a lightweight interactive pill inside the
 * composer capsule, keeping a single native Liquid Glass layer on the composer.
 */
export function ComposerAction({
  accessibilityLabel,
  children,
  className,
  disabled = false,
  onPress,
  style,
  testID,
  transparent = false,
}: ComposerActionProps) {
  const fill = className || (transparent ? 'bg-transparent' : 'bg-secondary');
  const { animatedStyle, handlePressIn, handlePressOut } = useTactilePress({
    disabled,
    scaleTo: pressMotion.scale,
  });

  return (
    <Pressable
      accessibilityLabel={accessibilityLabel}
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      hitSlop={actionHitSlop}
      onPress={onPress}
      onPressIn={handlePressIn}
      onPressOut={handlePressOut}
      style={style}
      testID={testID}
    >
      <Animated.View style={animatedStyle}>
        <View className={`rounded-full ${fill}`} collapsable={false} style={actionStyle}>
          {children}
        </View>
      </Animated.View>
    </Pressable>
  );
}

ComposerAction.displayName = 'Composer.Action';
