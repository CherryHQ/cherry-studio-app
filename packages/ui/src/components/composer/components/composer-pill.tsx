import { Pressable, View } from 'react-native';
import Animated from 'react-native-reanimated';
import { useResolveClassNames } from 'uniwind';

import { pressMotion } from '../../../motion';
import { useTactilePress } from '../../button/use-tactile-press';
import { SurfaceFrame } from '../../surface/surface-frame/surface-frame';
import type { ComposerPillProps } from '../composer.types';
import { actionHitSlop, composerActionSize, pillStyle } from '../utils/composer-layout';

/**
 * `Composer.Action`'s wide sibling: the same height and material, but sized to a
 * label rather than to an icon. Use it when a tool has to say what it is set to
 * — the model in use, a mode — instead of only what it does.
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
  // Same reason as `Composer.Action`: preserve the shipped glass tint while the
  // non-glass fallback uses the same semantic fill. Explicit fills still drive
  // both branches.
  const fallbackClassName = className ?? 'bg-secondary';
  const fill = useResolveClassNames(className ?? 'bg-secondary');
  const tintColor = typeof fill.backgroundColor === 'string' ? fill.backgroundColor : undefined;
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
        <SurfaceFrame
          className={fallbackClassName}
          cornerRadius={composerActionSize / 2}
          interactive
          style={pillStyle}
          tintColor={tintColor}
        >
          {icon ? <View className="shrink-0">{icon}</View> : null}
          {children}
        </SurfaceFrame>
      </Animated.View>
    </Pressable>
  );
}

ComposerPill.displayName = 'Composer.Pill';
