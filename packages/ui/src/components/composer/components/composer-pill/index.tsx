import { useTactilePress } from '@ui/components/button/use-tactile-press';
import type { ComposerPillProps } from '@ui/components/composer/composer.types';
import { actionHitSlop, pillStyle } from '@ui/components/composer/utils/composer-layout';
import { pressMotion } from '@ui/motion/tokens';
import { Pressable, View } from 'react-native';
import Animated from 'react-native-reanimated';

/**
 * `Composer.Action`'s wide sibling: the same height and material, but sized to a
 * label rather than to an icon. Rendered as a lightweight pill inside the main
 * composer capsule so it never nests `GlassView` inside `GlassView`.
 */
export function ComposerPill({
  accessibilityLabel,
  children,
  disabled = false,
  icon,
  onPress,
  testID,
}: ComposerPillProps) {
  const { animatedStyle, handlePressIn, handlePressOut } = useTactilePress({
    disabled,
    scaleTo: pressMotion.subtleScale,
  });

  return (
    <Pressable
      accessibilityLabel={accessibilityLabel}
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      // A pill is the only thing in the toolbar that can be arbitrarily wide, so
      // it is also the thing that has to give: without this, a long label pushes
      // the send button off the row.
      className="min-w-0 shrink"
      disabled={disabled}
      hitSlop={actionHitSlop}
      onPress={onPress}
      onPressIn={handlePressIn}
      onPressOut={handlePressOut}
      testID={testID}
    >
      <Animated.View style={animatedStyle}>
        <View className="rounded-full bg-secondary" collapsable={false} style={pillStyle}>
          {icon ? <View className="shrink-0">{icon}</View> : null}
          {children}
        </View>
      </Animated.View>
    </Pressable>
  );
}

ComposerPill.displayName = 'Composer.Pill';
