import type { ReactNode } from 'react';
import { Pressable, View } from 'react-native';
import Animated from 'react-native-reanimated';

import { pressMotion } from '../../../../motion';
import { useTactilePress } from '../../../button/use-tactile-press';
import type { ComposerPillProps } from '../../composer.types';
import { actionHitSlop, pillStyle } from '../../utils/composer-layout';

/**
 * `Composer.Action`'s wide sibling: the same height and material, but sized to a
 * label rather than to an icon. Rendered as a lightweight pill inside the main
 * composer capsule so it never nests `GlassView` inside `GlassView`.
 */
export function ComposerPill({
  accessibilityLabel,
  children,
  className,
  disabled = false,
  icon,
  onPress,
  style,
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
      style={style}
      testID={testID}
    >
      <Animated.View style={animatedStyle}>
        <View
          className={className ? `rounded-full ${className}` : 'rounded-full bg-secondary'}
          collapsable={false}
          style={pillStyle}
        >
          {icon ? <View className="shrink-0">{icon}</View> : null}
          {children}
        </View>
      </Animated.View>
    </Pressable>
  );
}

ComposerPill.displayName = 'Composer.Pill';

/** Share the surface, never the press target or the model's lock state. */
export function ComposerPillGroup({
  children,
  trailing,
}: {
  children: ReactNode;
  trailing: ReactNode;
}) {
  return (
    <View className="min-w-0 shrink flex-row items-center rounded-full bg-secondary">
      <View className="min-w-0 shrink">{children}</View>
      <View className="h-3.5 w-px shrink-0 bg-border-strong" />
      {trailing}
    </View>
  );
}
