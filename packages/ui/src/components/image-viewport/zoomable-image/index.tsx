import { Image } from '@ui/components/image';
import { type ComponentProps, useMemo, useState } from 'react';
import { View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated from 'react-native-reanimated';

import { useImageZoom } from '../use-image-zoom';

export type ZoomableImageProps = {
  accessibilityLabel: string;
  bottomBalanceInset?: number;
  height: number;
  onError?: () => void;
  onLoad?: ComponentProps<typeof Image>['onLoad'];
  onZoomChange?: (isZoomed: boolean) => void;
  uri: string;
  width: number;
  sourceResolution?: 'original' | 'display';
};

// A single pannable, pinch- and double-tap-zoomable image. Pan stays disabled at
// rest so it does not compete with the navigation gesture.
export function ZoomableImage({
  accessibilityLabel,
  bottomBalanceInset = 0,
  height,
  onError,
  onLoad,
  onZoomChange,
  uri,
  width,
  sourceResolution = 'display',
}: ZoomableImageProps) {
  const [isZoomed, setIsZoomed] = useState(false);
  const contentHeight = Math.max(1, height - Math.max(0, bottomBalanceInset));

  const { animatedStyle, beginPan, doubleTap, panBy, pinch, settlePan } = useImageZoom({
    height: contentHeight,
    width,
    onZoomChange: (zoomed) => {
      setIsZoomed(zoomed);
      onZoomChange?.(zoomed);
    },
    resetNotification: 'animation-end',
  });
  const gesture = useMemo(() => {
    const pan = Gesture.Pan()
      .enabled(isZoomed)
      .maxPointers(1)
      .onStart(() => {
        beginPan();
      })
      .onUpdate((event) => {
        panBy(event.translationX, event.translationY);
      })
      .onEnd(() => {
        settlePan();
      });
    return Gesture.Race(doubleTap, Gesture.Simultaneous(pinch, pan));
  }, [beginPan, doubleTap, isZoomed, panBy, pinch, settlePan]);

  return (
    <GestureDetector gesture={gesture}>
      <View style={{ height, width }}>
        <Animated.View style={[{ height: contentHeight, width }, animatedStyle]}>
          <Image
            accessibilityLabel={accessibilityLabel}
            allowDownscaling={sourceResolution !== 'original'}
            cachePolicy={sourceResolution === 'original' ? 'disk' : 'memory-disk'}
            contentFit="contain"
            onError={onError}
            onLoad={onLoad}
            source={uri}
            className="size-full"
            transition={120}
          />
        </Animated.View>
      </View>
    </GestureDetector>
  );
}
