import { useLayoutEffect } from 'react';
import {
  KeyboardController,
  type NativeEvent,
  useGenericKeyboardHandler,
  useReanimatedKeyboardAnimation,
} from 'react-native-keyboard-controller';
import { useAnimatedStyle, useDerivedValue, useSharedValue } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { scheduleOnUI } from 'react-native-worklets';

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
  // iOS publishes the destination at keyboard start. Follow the actual movement frames
  // so the center and the fitted image size always describe the same visible area.
  const movement = useSharedValue(() => {
    const height = KeyboardController.isVisible() ? KeyboardController.state().height : 0;
    return { height, progress: height > 0 ? 1 : 0, needsInitialSync: true };
  });
  const track = ({ height, progress }: NativeEvent) => {
    'worklet';
    movement.set({ height, progress, needsInitialSync: false });
  };
  useGenericKeyboardHandler(
    {
      onStart: () => {
        'worklet';
        const current = movement.get();
        if (current.needsInitialSync) movement.set({ ...current, needsInitialSync: false });
      },
      onMove: track,
      onInteractive: track,
      onEnd: track,
    },
    [movement],
  );
  useLayoutEffect(() => {
    // The keyboard can settle between render and registration. Any newer event takes priority.
    scheduleOnUI(() => {
      'worklet';
      if (movement.get().needsInitialSync) {
        movement.set({
          height: -keyboardHeight.get(),
          progress: keyboardProgress.get(),
          needsInitialSync: false,
        });
      }
    });
  }, [keyboardHeight, keyboardProgress, movement]);
  const canvasInsets = useDerivedValue(() => {
    const { height, progress } = movement.get();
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
