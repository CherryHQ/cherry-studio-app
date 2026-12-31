import {
  getComposerKeyboardStickyOffset,
  previewBottomInset,
} from '@ui/components/composer/utils/composer-dock-layout';
import { useLandscapeViewport } from '@ui/layout/screen-orientation';
import { useVerticalBarRegion } from '@ui/layout/system-bar';
import type { PropsWithChildren } from 'react';
import { View } from 'react-native';
import { useReanimatedKeyboardAnimation } from 'react-native-keyboard-controller';
import Animated, { useAnimatedStyle } from 'react-native-reanimated';

import { useComposerExpansion } from '../composer-expansion';

const clearanceClasses = {
  fill: 'flex-1',
  greeting: 'flex-1 items-center justify-center px-6',
  empty: 'flex-1 items-center justify-center px-8',
  notice: 'flex-1 justify-center gap-3 px-8',
} as const;

type ComposerClearanceProps = PropsWithChildren<{
  layout?: 'fill' | 'greeting' | 'empty' | 'notice';
  contentBottomInset?: number;
}>;

export function ComposerClearance({
  children,
  layout = 'fill',
  contentBottomInset,
}: ComposerClearanceProps) {
  const resolvedBottomInset = contentBottomInset ?? (layout === 'empty' ? previewBottomInset : 0);
  const composer = useComposerExpansion()?.meta;
  const composerInset = composer?.contentInset;
  const dockLift = composer?.dockLift;
  const liveDockHeight = composer?.compactDockHeight;
  const { height: keyboardHeight, progress: keyboardProgress } = useReanimatedKeyboardAnimation();
  const { insets, isCompactLandscape } = useLandscapeViewport();
  const bar = useVerticalBarRegion();
  const compactGreeting = layout === 'greeting' && isCompactLandscape && Boolean(bar);
  const keyboardOffset = getComposerKeyboardStickyOffset(insets.bottom);
  const paddingStyle = useAnimatedStyle(() => ({
    paddingBottom: resolvedBottomInset + (composerInset?.get() ?? 0),
  }));
  const translateStyle = useAnimatedStyle(() => {
    const settledHeight = composerInset?.get() ?? 0;
    const lift =
      dockLift?.get() ??
      Math.max(0, -keyboardHeight.get() - keyboardProgress.get() * keyboardOffset);
    const heightDelta = (liveDockHeight?.get() ?? settledHeight) - settledHeight;
    // A short Duo viewport has no room for the greeting between the title and focused field.
    const translateY = compactGreeting ? 0 : -(lift + heightDelta) / 2;
    return {
      opacity: compactGreeting ? 1 - keyboardProgress.get() : 1,
      transform: [{ translateY: translateY === 0 ? 0 : translateY }],
    };
  });

  return (
    <Animated.View className={clearanceClasses[layout]} style={paddingStyle}>
      {layout === 'fill' ? (
        <Animated.View className="flex-1" style={translateStyle}>
          {children}
        </Animated.View>
      ) : (
        <View
          collapsable={false}
          className={layout === 'notice' ? 'w-full' : 'w-full items-center'}
        >
          <Animated.View
            className={layout === 'notice' ? 'w-full gap-3' : 'w-full items-center'}
            style={translateStyle}
          >
            {children}
          </Animated.View>
        </View>
      )}
    </Animated.View>
  );
}
