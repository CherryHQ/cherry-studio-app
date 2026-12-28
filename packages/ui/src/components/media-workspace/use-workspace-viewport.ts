import { use } from 'react';
import { useReanimatedKeyboardAnimation } from 'react-native-keyboard-controller';
import { useAnimatedStyle, useDerivedValue, useSharedValue } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { KeyboardMovementContext } from '../../layout/keyboard-movement';
import { getComposerKeyboardStickyOffset } from '../composer/utils/composer-dock-layout';

/** Zoom bounds and recovery scrolling need the actual space above the keyboard and dock. */
export function useWorkspaceViewport() {
  const insets = useSafeAreaInsets();
  // While typing, the image yields the space above the keyboard and composer.
  const dockHeight = useSharedValue(0);
  const keyboard = useReanimatedKeyboardAnimation();
  const { height: keyboardHeight, progress: keyboardProgress } = keyboard;
  const { height: frameHeight, progress: frameProgress } = use(KeyboardMovementContext) ?? keyboard;
  const keyboardOffset = getComposerKeyboardStickyOffset(insets.bottom);
  // Keep keyboard motion observable by every style, even when the dock height stays fixed.
  const keyboardLift = useDerivedValue(() =>
    Math.max(0, -keyboardHeight.get() - keyboardProgress.get() * keyboardOffset),
  );
  const canvasInsets = useDerivedValue(() => {
    const height = -frameHeight.get();
    const progress = frameProgress.get();
    return {
      top: progress * (insets.top + 56),
      bottom: progress * (dockHeight.get() + 56) + Math.max(0, height - progress * keyboardOffset),
    };
  });
  const canvasInset = useDerivedValue(() => canvasInsets.get().top + canvasInsets.get().bottom);
  const canvasStyle = useAnimatedStyle(() => {
    const { top, bottom } = canvasInsets.get();
    return { transform: [{ translateY: (top - bottom) / 2 }] };
  });
  const overlayStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: -(dockHeight.get() + 10 + keyboardLift.get()) }],
  }));
  const generationStateStyle = useAnimatedStyle(() => ({
    paddingBottom: dockHeight.get() + 24 + keyboardLift.get(),
  }));

  return {
    insets,
    canvasInset,
    canvasStyle,
    overlayStyle,
    generationStateStyle,
    onDockHeightChange: (height: number) => dockHeight.set(height),
  };
}
