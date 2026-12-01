import { Image } from '@cherrystudio/ui/components';
import { useImage, type ImageRef } from 'expo-image';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Dimensions, StyleSheet, Text, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { runOnJS } from 'react-native-reanimated';

import { useImageZoom } from '@/frontend/hooks/useImageZoom';

import { fitPaintingImage, type PaintingAnnotation } from '../utils/paintingAnnotations';

const MARKER_SIZE = 30;
const MARKER_HIT_RADIUS = 24;
const SWIPE_DISTANCE = 60;

type CanvasSize = { height: number; width: number };

type PaintingFocusCanvasProps = {
  accessibilityLabel: string;
  annotations: readonly PaintingAnnotation[];
  canAnnotate: boolean;
  imageCount: number;
  mediaType: string;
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
 * horizontal swipe at rest moves between the images of one generation. Annotation coordinates are normalized to the image itself,
 * excluding letterboxing, so they survive keyboard and zoom changes.
 */
export function PaintingFocusCanvas(props: PaintingFocusCanvasProps) {
  const mediaType = props.mediaType.split(';')[0].trim().toLowerCase();
  if (mediaType === 'image/gif') {
    return <PaintingFocusCanvasContent {...props} imageSource={props.uri} />;
  }
  return <StillPaintingFocusCanvas {...props} />;
}

function StillPaintingFocusCanvas(props: PaintingFocusCanvasProps) {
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
    <PaintingFocusCanvasContent
      {...props}
      imageSource={imageSource}
      isLoadingFailed={isLoadingFailed}
    />
  );
}

function PaintingFocusCanvasContent({
  accessibilityLabel,
  annotations,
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
}: PaintingFocusCanvasProps & {
  imageSource: ImageRef | string | null;
  isLoadingFailed?: boolean;
}) {
  const { t } = useTranslation();
  const [size, setSize] = useState<CanvasSize>({ height: 0, width: 0 });
  const [isZoomed, setIsZoomed] = useState(false);
  const [failedUri, setFailedUri] = useState<string | null>(null);
  // GIFs report their dimensions from the view; still images already have a bounded ImageRef.
  const [loadedImage, setLoadedImage] = useState<{ ratio: number; uri: string } | null>(null);
  const loadedRatio = loadedImage?.uri === uri ? loadedImage.ratio : null;
  const sourceRatio =
    imageSource && typeof imageSource !== 'string'
      ? imageSource.width / imageSource.height
      : loadedRatio;
  const image = sourceRatio
    ? fitPaintingImage(size.width, size.height, sourceRatio)
    : { height: size.height, left: 0, top: 0, width: size.width };

  const { height, width } = size;
  const { animatedStyle, doubleTap, panBy, pinch, scale, settlePan } = useImageZoom({
    height,
    width,
    onZoomChange: setIsZoomed,
    resetNotification: 'immediate',
  });

  function markerAt(x: number, y: number) {
    return annotations.find(
      (annotation) =>
        Math.hypot(
          image.left + annotation.x * image.width - x,
          image.top + annotation.y * image.height - y,
        ) <= MARKER_HIT_RADIUS,
    );
  }

  function handleTap(x: number, y: number) {
    const marker = markerAt(x, y);
    if (marker) onSelectAnnotation(marker.id);
  }

  function handleLongPress(x: number, y: number) {
    if (!canAnnotate) return;
    const marker = markerAt(x, y);
    if (marker) {
      onRemoveAnnotation(marker.id);
      return;
    }
    const nx = (x - image.left) / image.width;
    const ny = (y - image.top) / image.height;
    if (nx < 0 || nx > 1 || ny < 0 || ny > 1) return;
    onAddAnnotation(nx, ny);
  }

  // Zoomed: pan the image. At rest: a horizontal swipe changes the image.
  const pan = Gesture.Pan()
    .activeOffsetX([-12, 12])
    .onUpdate((event) => {
      if (scale.value <= 1) return;
      panBy(event.translationX, event.translationY);
    })
    .onEnd((event) => {
      if (scale.value > 1) {
        settlePan();
        return;
      }
      if (imageCount > 1 && Math.abs(event.translationX) > SWIPE_DISTANCE) {
        runOnJS(onSwipe)(event.translationX < 0 ? 1 : -1);
      }
    });

  const singleTap = Gesture.Tap().onEnd((event) => {
    runOnJS(handleTap)(event.x, event.y);
  });

  const longPress = Gesture.LongPress()
    .minDuration(400)
    .onStart((event) => {
      runOnJS(handleLongPress)(event.x, event.y);
    });

  const gesture = Gesture.Race(
    longPress,
    Gesture.Exclusive(doubleTap, singleTap),
    Gesture.Simultaneous(pinch, pan),
  );

  return (
    <View
      className="flex-1"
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
          <Animated.View
            accessibilityHint={canAnnotate ? t('painting.focus.annotationHint') : undefined}
            accessibilityLabel={accessibilityLabel}
            accessible
            style={[{ height, width }, animatedStyle]}
          >
            {isLoadingFailed || failedUri === uri ? (
              <View className="flex-1 items-center justify-center px-8">
                <Text className="text-center text-muted-foreground text-sm">
                  {t('painting.focus.imageUnavailable')}
                </Text>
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
            {sourceRatio && !isZoomed
              ? annotations.map((annotation) => (
                  <View
                    accessibilityLabel={t('painting.editor.annotation', { number: annotation.id })}
                    accessibilityState={{ selected: annotation.id === selectedAnnotationId }}
                    className={
                      annotation.id === selectedAnnotationId
                        ? 'absolute items-center justify-center rounded-full border-[3px] border-constant-white bg-primary'
                        : 'absolute items-center justify-center rounded-full border-[1.5px] border-constant-white bg-primary'
                    }
                    key={annotation.id}
                    pointerEvents="none"
                    style={{
                      height: MARKER_SIZE,
                      left: image.left + annotation.x * image.width - MARKER_SIZE / 2,
                      top: image.top + annotation.y * image.height - MARKER_SIZE / 2,
                      width: MARKER_SIZE,
                    }}
                  >
                    <Text className="font-semibold text-primary-foreground text-xs">
                      {annotation.id}
                    </Text>
                  </View>
                ))
              : null}
          </Animated.View>
        </GestureDetector>
      ) : null}
    </View>
  );
}
