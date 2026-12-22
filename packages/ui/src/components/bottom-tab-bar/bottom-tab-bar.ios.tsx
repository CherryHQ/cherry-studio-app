import { BottomTabBarLoupe } from './bottom-tab-bar-loupe';
import type { BottomTabBarProps } from './bottom-tab-bar.types';

/**
 * Borderless compact bottom tab bar for iOS with GPU-accelerated Skia SkSL Liquid Glass loupe
 * during tab switches and horizontal scrubbing.
 */
export function BottomTabBar<TValue extends string>(props: BottomTabBarProps<TValue>) {
  return <BottomTabBarLoupe {...props} />;
}
