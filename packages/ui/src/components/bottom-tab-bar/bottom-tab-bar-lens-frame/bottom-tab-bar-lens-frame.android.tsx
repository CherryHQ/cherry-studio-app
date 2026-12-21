import type { BottomTabBarLensFrameProps } from './bottom-tab-bar-lens-frame.types';
import { BottomTabBarLoupeFrame } from './bottom-tab-bar-loupe-canvas';

/** GPU-accelerated Skia SkSL local loupe lens overlay for Android `BottomTabBar`. */
export function BottomTabBarLensFrame(props: BottomTabBarLensFrameProps) {
  return <BottomTabBarLoupeFrame {...props} />;
}
