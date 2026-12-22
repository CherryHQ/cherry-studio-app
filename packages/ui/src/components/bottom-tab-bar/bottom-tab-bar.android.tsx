import { BottomTabBarLoupe } from './bottom-tab-bar-loupe';
import type { BottomTabBarProps } from './bottom-tab-bar.types';

/**
 * Borderless compact bottom tab bar for Android with the shared Skia SkSL local loupe lens
 * during tab switches and horizontal scrubbing, falling back to static fill when reduced.
 */
export function BottomTabBar<TValue extends string>(props: BottomTabBarProps<TValue>) {
  return <BottomTabBarLoupe {...props} />;
}
