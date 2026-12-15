import { type PropsWithChildren, type ReactNode } from 'react';
import { Platform, View } from 'react-native';
import Animated, { Extrapolation, interpolate, useAnimatedStyle } from 'react-native-reanimated';

import { ProgressiveBlur } from '../components/progressive-blur';
import { useFullScreenLayerProgress, useIsFullScreenLayerPresented } from './full-screen-layer';
import { ReadingFrame } from './reading-frame';

/** By this point of a layer's growth, an in-app header has faded out under it. */
const HEADER_FADE_END = 0.5;

/** Places the header inside the conversation or above it, respecting a full-screen reader. */
export function ConversationFrame({
  children,
  headerPlacement = 'overlay',
  surface = 'default',
  headerHidden,
  renderHeader,
}: PropsWithChildren<{
  headerPlacement?: 'overlay' | 'inline';
  surface?: 'sheet' | 'default';
  headerHidden?: boolean;
  renderHeader: (hidden?: boolean) => ReactNode;
}>) {
  const isLayerPresented = useIsFullScreenLayerPresented();
  const layerProgress = useFullScreenLayerProgress();
  const headerFadeStyle = useAnimatedStyle(() => ({
    opacity: interpolate(
      layerProgress?.get() ?? 0,
      [0, HEADER_FADE_END],
      [1, 0],
      Extrapolation.CLAMP,
    ),
  }));
  const bodySurfaceClassName = surface === 'sheet' ? 'bg-transparent' : 'bg-chat-background';
  if (headerPlacement === 'inline') {
    return (
      <>
        {renderHeader()}
        <View className={`flex-1 ${bodySurfaceClassName}`}>
          <ReadingFrame>{children}</ReadingFrame>
        </View>
      </>
    );
  }
  return (
    <ProgressiveBlur.Scope>
      <ProgressiveBlur.Target
        className={bodySurfaceClassName}
        navigationBarTopEdge={surface === 'sheet' ? 'none' : 'soft'}
      >
        <ReadingFrame>{children}</ReadingFrame>
      </ProgressiveBlur.Target>
      {Platform.OS === 'android' ? (
        // Android draws its header in the app, so it fades with the layer's motion on the UI
        // thread; removing it partway through would stall the motion and pop.
        <Animated.View
          className="absolute inset-0"
          importantForAccessibility={isLayerPresented ? 'no-hide-descendants' : 'auto'}
          pointerEvents={isLayerPresented ? 'none' : 'box-none'}
          style={headerFadeStyle}
        >
          {renderHeader(headerHidden)}
        </Animated.View>
      ) : (
        renderHeader(headerHidden || isLayerPresented)
      )}
    </ProgressiveBlur.Scope>
  );
}
