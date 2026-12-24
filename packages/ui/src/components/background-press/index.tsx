import { useCallback } from 'react';
import type { ViewProps } from 'react-native';

import { cn } from '../../utils/cn';
import { BackgroundPressAdapter } from './background-press-adapter/background-press-adapter';
import type { BackgroundPressAreaProps } from './background-press.types';

const ignorePress = () => {};

/**
 * Native recognition owns the press decision: scrolling, momentum stops, exclusions and nested
 * areas cancel it on the UI thread. It never claims the list's JS responder.
 */
export function BackgroundPressArea({
  disabled = false,
  fill,
  mode = 'background',
  className,
  onPress,
  ...props
}: BackgroundPressAreaProps) {
  const handlePress = useCallback(() => {
    if (!disabled) onPress();
  }, [disabled, onPress]);

  return (
    <BackgroundPressAdapter
      {...props}
      accessible={false}
      className={fill ? cn('flex-1', className) : className}
      enabled={!disabled}
      mode={mode}
      onBackgroundPress={handlePress}
    />
  );
}

/** A control with its own taps, menus or scrolling is not a background target. */
export function BackgroundPressExclusion({
  fullWidth,
  className,
  ...props
}: ViewProps & { fullWidth?: boolean }) {
  return (
    <BackgroundPressAdapter
      {...props}
      className={fullWidth ? cn('w-full', className) : className}
      accessible={false}
      enabled={false}
      mode="exclusion"
      onBackgroundPress={ignorePress}
    />
  );
}

export type { BackgroundPressAreaProps } from './background-press.types';
