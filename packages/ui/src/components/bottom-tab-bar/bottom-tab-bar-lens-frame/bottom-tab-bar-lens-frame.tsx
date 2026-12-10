import type { BottomTabBarLensFrameProps } from './bottom-tab-bar-lens-frame.types';

/** Non-iOS platforms render `BottomTabBar` via `bottom-tab-bar.tsx` without a GPU loupe. */
export function BottomTabBarLensFrame(_props: BottomTabBarLensFrameProps) {
  return null;
}
