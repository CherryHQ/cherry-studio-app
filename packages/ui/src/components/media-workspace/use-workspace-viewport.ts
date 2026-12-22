import { useReanimatedKeyboardAnimation } from 'react-native-keyboard-controller';
import { useAnimatedStyle, useDerivedValue, useSharedValue } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { getComposerKeyboardStickyOffset } from '../composer/utils/composer-dock-layout';

/** Zoom bounds and recovery scrolling need the actual space above the keyboard and dock. */
export function useWorkspaceViewport() {
  const insets = useSafeAreaInsets();
  // While typing, the image yields the space above the keyboard and composer.
  const dockHeight = useSharedValue(0);
  const { height: keyboardHeight, progress: keyboardProgress } = useReanimatedKeyboardAnimation();
  const keyboardOffset = getComposerKeyboardStickyOffset(insets.bottom);
  // Keep keyboard motion observable by every style, even when the dock height stays fixed.
  const keyboardLift = useDerivedValue(() =>
    Math.max(0, -keyboardHeight.get() - keyboardProgress.get() * keyboardOffset),
  );
  const canvasStyle = useAnimatedStyle(() => ({
    paddingBottom: keyboardProgress.get() * (dockHeight.get() + 56) + keyboardLift.get(),
    paddingTop: keyboardProgress.get() * (insets.top + 56),
  }));
  const overlayStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: -(dockHeight.get() + 10 + keyboardLift.get()) }],
  }));
  const generationStateStyle = useAnimatedStyle(() => ({
    paddingBottom: dockHeight.get() + 24 + keyboardLift.get(),
  }));

  return {
    insets,
    canvasStyle,
    overlayStyle,
    generationStateStyle,
    onDockHeightChange: (height: number) => dockHeight.set(height),
  };
}
