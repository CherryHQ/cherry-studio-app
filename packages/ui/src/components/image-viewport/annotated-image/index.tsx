import { useImage, type ImageRef } from 'expo-image';
import { use, useMemo, useState } from 'react';
import { Dimensions, StyleSheet, Text, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { ContentStack } from '../../../layout/content-stack';
import { useCommittedCallback } from '../../../utils/use-committed-callback';
import { Image } from '../../image';
import { Typography } from '../../typography';
import { fitImage, fitImageViewport, screenPointToCanvasPoint } from '../image-coordinates';
import { useImageZoom } from '../use-image-zoom';
import { ImageViewportInsetContext } from '../viewport-inset';

export type ImageAnnotation = { id: number; x: number; y: number };
const MARKER_SIZE = 30;
const MARKER_HIT_RADIUS = 24;
const SWIPE_DISTANCE = 60;

type CanvasSize = { height: number; width: number };

export type AnnotatedImageProps = {
  accessibilityLabel: string;
  annotations: readonly ImageAnnotation[];
  canAnnotate: boolean;
  imageCount: number;
  /** Animated and vector sources decode in the view instead of using a bounded raster. */
  decode: 'screen' | 'native';
  annotationHint: string;
  annotationLabel: (id: number) => string;
  unavailableLabel: string;
  onAddAnnotation: (x: number, y: number) => void;
  onRemoveAnnotation: (id: number) => void;
  onSelectAnnotation: (id: number) => void;
  onSwipe: (direction: 1 | -1) => void;
  selectedAnnotationId: number | null;
  uri: string;
};

/**
 * The focused image, full-bleed. Each gesture has one owner:
 * tap only selects a marker, long press drops an annotation at the pressed
 * point (or removes the marker under it), pinch and double tap zoom, and a
 * horizontal swipe at rest requests another image. Coordinates exclude the margins,
 * so they survive keyboard and zoom changes.
 */
export function AnnotatedImage(props: AnnotatedImageProps) {
  if (props.decode === 'native') {
    return <AnnotatedImageContent {...props} imageSource={props.uri} />;
  }
  return <StillAnnotatedImage {...props} />;
}

function StillAnnotatedImage(props: AnnotatedImageProps) {
  const [isLoadingFailed, setIsLoadingFailed] = useState(false);
  // Decode once at screen resolution; keyboard layout changes reuse these pixels.
  const screen = Dimensions.get('screen');
  const decodeSize = Math.ceil(Math.max(screen.width, screen.height) * screen.scale);
  const imageSource = useImage(
    props.uri,
    {
      maxHeight: decodeSize,
      maxWidth: decodeSize,
      onError: () => setIsLoadingFailed(true),
    },
    [decodeSize],
  );
  return (
    <AnnotatedImageContent {...props} imageSource={imageSource} isLoadingFailed={isLoadingFailed} />
  );
}

function noop() {}

function AnnotatedImageContent({
  accessibilityLabel,
  annotations,
  annotationHint,
  annotationLabel,
  unavailableLabel,
  canAnnotate,
  imageCount,
  imageSource,
  isLoadingFailed = false,
  onAddAnnotation,
  onRemoveAnnotation,
  onSelectAnnotation,
  onSwipe,
  selectedAnnotationId,
  uri,
}: AnnotatedImageProps & {
  imageSource: ImageRef | string | null;
  isLoadingFailed?: boolean;
}) {
  const [size, setSize] = useState<CanvasSize>({ height: 0, width: 0 });
  const [failedUri, setFailedUri] = useState<string | null>(null);
  // GIFs report their dimensions from the view; still images already have a bounded ImageRef.
  const [loadedImage, setLoadedImage] = useState<{ ratio: number; uri: string } | null>(null);
  const loadedRatio = loadedImage?.uri === uri ? loadedImage.ratio : null;
  const sourceRatio =
    imageSource && typeof imageSource !== 'string'
      ? imageSource.width / imageSource.height
      : loadedRatio;
  const image = sourceRatio
    ? fitImage(size.width, size.height, sourceRatio)
    : { height: size.height, left: 0, top: 0, width: size.width };

  const { height, width } = size;
  const inset = use(ImageViewportInsetContext);
  const viewport = useDerivedValue(() => fitImageViewport(height, image.height, inset?.get() ?? 0));
  const {
    animatedStyle,
    beginPan,
    doubleTap,
    panBy,
    pinch,
    pinchActive,
    scale,
    settlePan,
    translateX,
    translateY,
  } = useImageZoom({
    height,
    width,
    viewport,
    onZoomChange: noop,
    resetNotification: 'immediate',
  });
  const pinScaleStyle = useAnimatedStyle(() => {
    const displayScale = Math.max(1, scale.get()) * viewport.get().scale;
    return { transform: [{ scale: displayScale > 0 ? 1 / displayScale : 0 }] };
  });

  function handlePress(
    action: 'select' | 'edit',
    screenX: number,
    screenY: number,
    currentScale: number,
    currentTx: number,
    currentTy: number,
    fitScale: number,
  ) {
    if (fitScale <= 0 || (action === 'edit' && !canAnnotate)) return;
    const { x, y } = screenPointToCanvasPoint(
      screenX,
      screenY,
      width,
      height,
      currentScale,
      currentTx,
      currentTy,
      fitScale,
    );
    // Inverting the fit transform can round an exact boundary tap just outside the radius.
    const hitRadius =
      MARKER_HIT_RADIUS / (Math.max(1, currentScale) * fitScale) +
      Number.EPSILON * Math.max(width, height);
    const marker = annotations.find(
      (annotation) =>
        Math.hypot(
          image.left + annotation.x * image.width - x,
          image.top + annotation.y * image.height - y,
        ) <= hitRadius,
    );
    if (action === 'select') {
      if (marker) onSelectAnnotation(marker.id);
      return;
    }
    if (marker) {
      onRemoveAnnotation(marker.id);
      return;
    }
    const nx = (x - image.left) / image.width;
    const ny = (y - image.top) / image.height;
    if (nx < 0 || nx > 1 || ny < 0 || ny > 1) return;
    onAddAnnotation(nx, ny);
  }

  const triggerPress = useCommittedCallback(handlePress);
  const triggerSwipe = useCommittedCallback((direction: 1 | -1) => {
    if (imageCount > 1) {
      onSwipe(direction);
    }
  });

  // Zoomed: pan the image freely. At rest: a horizontal swipe changes the image.
  const isPanningZoomed = useSharedValue(false);
  const gesture = useMemo(() => {
    const pan = Gesture.Pan()
      .minDistance(6)
      .maxPointers(1)
      .onStart(() => {
        if (pinchActive.get() || scale.get() <= 1 || viewport.get().height === 0) {
          isPanningZoomed.set(false);
          return;
        }
        isPanningZoomed.set(true);
        beginPan();
      })
      .onUpdate((event) => {
        if (pinchActive.get() || viewport.get().height === 0) return;
        if (!isPanningZoomed.get()) {
          if (scale.get() <= 1) return;
          isPanningZoomed.set(true);
        }
        panBy(event.translationX, event.translationY);
      })
      .onEnd((event) => {
        const wasPanning = isPanningZoomed.get();
        isPanningZoomed.set(false);
        if (pinchActive.get() || viewport.get().height === 0) return;
        if (wasPanning || scale.get() > 1) {
          settlePan();
          return;
        }
        if (
          Math.abs(event.translationX) > SWIPE_DISTANCE &&
          Math.abs(event.translationX) > Math.abs(event.translationY)
        ) {
          scheduleOnRN(triggerSwipe, event.translationX < 0 ? 1 : -1);
        }
      })
      .onFinalize(() => {
        isPanningZoomed.set(false);
      });

    const singleTap = Gesture.Tap().onEnd((event) => {
      scheduleOnRN(
        triggerPress,
        'select',
        event.x,
        event.y,
        scale.get(),
        translateX.get(),
        translateY.get(),
        viewport.get().scale,
      );
    });

    const longPress = Gesture.LongPress()
      .minDuration(400)
      .onStart((event) => {
        scheduleOnRN(
          triggerPress,
          'edit',
          event.x,
          event.y,
          scale.get(),
          translateX.get(),
          translateY.get(),
          viewport.get().scale,
        );
      });

    return Gesture.Race(
      longPress,
      Gesture.Exclusive(doubleTap, singleTap),
      Gesture.Simultaneous(pinch, pan),
    );
  }, [
    beginPan,
    doubleTap,
    isPanningZoomed,
    panBy,
    pinch,
    pinchActive,
    scale,
    settlePan,
    translateX,
    translateY,
    triggerPress,
    triggerSwipe,
    viewport,
  ]);

  return (
    <ContentStack
      size="fill"
      onLayout={({ nativeEvent: { layout } }) =>
        setSize((current) =>
          current.width === layout.width && current.height === layout.height
            ? current
            : { height: layout.height, width: layout.width },
        )
      }
    >
      {width > 0 && height > 0 ? (
        <GestureDetector gesture={gesture}>
          <View style={{ height, width }}>
            <Animated.View
              accessibilityHint={canAnnotate ? annotationHint : undefined}
              accessibilityLabel={accessibilityLabel}
              accessible
              style={[{ height, width }, animatedStyle]}
            >
              {isLoadingFailed || failedUri === uri ? (
                <View className="flex-1 items-center justify-center px-8">
                  <Typography.Description align="center">{unavailableLabel}</Typography.Description>
                </View>
              ) : (
                <Image
                  allowDownscaling={typeof imageSource === 'string'}
                  cachePolicy="memory-disk"
                  contentFit="contain"
                  onError={() => setFailedUri(uri)}
                  onLoad={({ source }) =>
                    setLoadedImage({ ratio: source.width / source.height, uri })
                  }
                  source={imageSource}
                  style={StyleSheet.absoluteFill}
                  transition={0}
                />
              )}
              {sourceRatio
                ? annotations.map((annotation) => (
                    <Animated.View
                      accessibilityLabel={annotationLabel(annotation.id)}
                      accessibilityState={{ selected: annotation.id === selectedAnnotationId }}
                      className={
                        annotation.id === selectedAnnotationId
                          ? 'absolute items-center justify-center rounded-full border-[3px] border-constant-white bg-primary'
                          : 'absolute items-center justify-center rounded-full border-[1.5px] border-constant-white bg-primary'
                      }
                      key={annotation.id}
                      pointerEvents="none"
                      style={[
                        {
                          height: MARKER_SIZE,
                          left: image.left + annotation.x * image.width - MARKER_SIZE / 2,
                          top: image.top + annotation.y * image.height - MARKER_SIZE / 2,
                          width: MARKER_SIZE,
                        },
                        pinScaleStyle,
                      ]}
                    >
                      <Text className="font-semibold text-primary-foreground text-xs">
                        {annotation.id}
                      </Text>
                    </Animated.View>
                  ))
                : null}
            </Animated.View>
          </View>
        </GestureDetector>
      ) : null}
    </ContentStack>
  );
}
