import { BottomTabBarLoupe } from './bottom-tab-bar-loupe';
import type { BottomTabBarProps } from './bottom-tab-bar.types';

/**
 * Borderless compact bottom tab bar for Android using the pure Reanimated UI-thread sliding
 * capsule with immediate tab dispatch (avoiding main-thread Skia `eglSwapBuffers` overhead).
 */
export function BottomTabBar<TValue extends string>(props: BottomTabBarProps<TValue>) {
  return <BottomTabBarLoupe {...props} enableLoupe={false} immediateSwitch />;
}
