import { Pressable } from 'react-native';
import Animated from 'react-native-reanimated';
import { useResolveClassNames } from 'uniwind';

import { pressMotion } from '../../../motion';
import { useTactilePress } from '../../button/use-tactile-press';
import { SurfaceFrame } from '../../surface/surface-frame/surface-frame';
import type { ComposerActionProps } from '../composer.types';
import { actionHitSlop, actionStyle, composerActionSize } from '../utils/composer-layout';

/**
 * A toolbar button: a circular surface carrying one icon. Every tool injected
 * into the toolbar should be one of these, so the row stays one size and one
 * material no matter who contributed it.
 */
export function ComposerAction({
  accessibilityLabel,
  children,
  className,
  disabled = false,
  onPress,
  style,
  testID,
}: ComposerActionProps) {
  // Glass inside glass renders nothing — the material has nothing behind it to
  // refract, so an untinted button on the composer's own surface is invisible
  // (measured: not one pixel of change across the circle's edge). Keep the
  // shipped glass tint while the fallback uses the same semantic fill; an
  // explicit caller fill still drives both branches.
  const fallbackClassName = className ?? 'bg-secondary';
  const fill = useResolveClassNames(className ?? 'bg-secondary');
  const tintColor = typeof fill.backgroundColor === 'string' ? fill.backgroundColor : undefined;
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
        <SurfaceFrame
          className={fallbackClassName}
          cornerRadius={composerActionSize / 2}
          interactive
          style={actionStyle}
          tintColor={tintColor}
        >
          {children}
        </SurfaceFrame>
      </Animated.View>
    </Pressable>
  );
}

ComposerAction.displayName = 'Composer.Action';
