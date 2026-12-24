import { useEffect, useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  type SharedValue,
  useAnimatedStyle,
  useSharedValue,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { FULL_IMAGE_CROP, moveCrop, type CropHandle } from '../crop-geometry';
import { ImageAnnotationOverlay } from '../image-annotation-overlay';
import { ImageCropPreview } from '../image-crop-preview/image-crop-preview';
import type {
  ImageCrop,
  ImageEdit,
  ImageEditGeometry,
  ImageEditorLabels,
} from '../image-editor.types';

const HANDLES: readonly CropHandle[] = [
  'left',
  'right',
  'top',
  'bottom',
  'top-left',
  'top-right',
  'bottom-left',
  'bottom-right',
];
const TARGET_SIZE = 44;

export function ImageCropCanvas({
  edit,
  geometry,
  ratio,
  labels,
  source,
  width,
  height,
  disabled,
  isDragging,
  onChange,
  onDragStateChange,
  onError,
  onPreviewReadyChange,
}: {
  edit: ImageEdit;
  geometry: ImageEditGeometry;
  ratio?: number;
  labels: ImageEditorLabels;
  source: { uri: string; width: number; height: number };
  width: number;
  height: number;
  disabled: boolean;
  isDragging: boolean;
  onChange: (crop: ImageCrop) => void;
  onDragStateChange: (isDragging: boolean) => void;
  onError: () => void;
  onPreviewReadyChange?: (isReady: boolean) => void;
}) {
  const rotatedWidth = geometry.width;
  const rotatedHeight = geometry.height;
  const scale = Math.min(width / rotatedWidth, height / rotatedHeight);
  const frameWidth = rotatedWidth * scale;
  const frameHeight = rotatedHeight * scale;
  const crop = useSharedValue(edit.crop);
  useEffect(() => {
    if (!isDragging) crop.value = edit.crop;
  }, [crop, edit.crop, isDragging]);
  useEffect(() => () => onDragStateChange(false), [onDragStateChange]);
  const minWidth = Math.min(
    edit.crop.width,
    Math.max(1 / rotatedWidth, Math.min(0.1, TARGET_SIZE / frameWidth)),
  );
  const minHeight = Math.min(
    edit.crop.height,
    Math.max(1 / rotatedHeight, Math.min(0.1, TARGET_SIZE / frameHeight)),
  );
  const shared = {
    crop,
    disabled,
    isDragging,
    frameWidth,
    frameHeight,
    minWidth,
    minHeight,
    onChange,
    onDragStateChange,
    bounds: geometry.bounds,
    ratio,
  };

  return (
    <View style={{ width: frameWidth, height: frameHeight }}>
      <ImageCropPreview
        matrix={geometry.matrix}
        onError={onError}
        onReadyChange={onPreviewReadyChange}
        scale={scale}
        source={source}
      />
      {edit.annotations && edit.annotations.length > 0 ? (
        <ImageAnnotationOverlay
          annotations={edit.annotations}
          crop={FULL_IMAGE_CROP}
          frameWidth={rotatedWidth}
          frameHeight={rotatedHeight}
          canvasWidth={frameWidth}
          canvasHeight={frameHeight}
          matrix={geometry.matrix}
          source={source}
        />
      ) : null}
      <CropShade crop={crop} height={frameHeight} width={frameWidth} />
      <CropControl {...shared} handle="move" />
      {HANDLES.map((handle) => (
        <CropControl
          {...shared}
          handle={handle}
          key={handle}
          value={
            handle === 'left'
              ? edit.crop.x
              : handle === 'right'
                ? edit.crop.x + edit.crop.width
                : handle === 'top'
                  ? edit.crop.y
                  : edit.crop.y + edit.crop.height
          }
          label={
            handle === 'left'
              ? labels.cropLeft
              : handle === 'right'
                ? labels.cropRight
                : handle === 'top'
                  ? labels.cropTop
                  : handle === 'bottom'
                    ? labels.cropBottom
                    : undefined
          }
        />
      ))}
    </View>
  );
}

function CropShade({
  crop,
  width,
  height,
}: {
  crop: SharedValue<ImageCrop>;
  width: number;
  height: number;
}) {
  const top = useAnimatedStyle(() => ({ height: crop.value.y * height, width }));
  const bottom = useAnimatedStyle(() => ({
    top: (crop.value.y + crop.value.height) * height,
    bottom: 0,
    width,
  }));
  const left = useAnimatedStyle(() => ({
    top: crop.value.y * height,
    height: crop.value.height * height,
    width: crop.value.x * width,
  }));
  const right = useAnimatedStyle(() => ({
    top: crop.value.y * height,
    height: crop.value.height * height,
    left: (crop.value.x + crop.value.width) * width,
    right: 0,
  }));
  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      <Animated.View className="absolute bg-constant-black/40" style={top} />
      <Animated.View className="absolute bg-constant-black/40" style={bottom} />
      <Animated.View className="absolute bg-constant-black/40" style={left} />
      <Animated.View className="absolute bg-constant-black/40" style={right} />
    </View>
  );
}

/**
 * The crop owns pans only inside the inset image region. It has no tap/long-press action.
 * A cancelled pan restores its starting rectangle; navigation edges remain platform-owned.
 * Edge handles expose adjustable actions so cropping is also possible without dragging.
 */
function CropControl({
  crop,
  disabled,
  isDragging,
  frameWidth,
  frameHeight,
  minWidth,
  minHeight,
  onChange,
  onDragStateChange,
  handle,
  label,
  value,
  bounds,
  ratio,
}: {
  crop: SharedValue<ImageCrop>;
  disabled: boolean;
  isDragging: boolean;
  frameWidth: number;
  frameHeight: number;
  minWidth: number;
  minHeight: number;
  onChange: (crop: ImageCrop) => void;
  onDragStateChange: (isDragging: boolean) => void;
  handle: CropHandle;
  label?: string;
  value?: number;
  bounds: ImageCrop;
  ratio?: number;
}) {
  const drag = useSharedValue<{
    startCrop: ImageCrop;
    frameWidth: number;
    frameHeight: number;
    minWidth: number;
    minHeight: number;
    bounds: ImageCrop;
    ratio?: number;
  } | null>(null);
  const origin = useSharedValue<{ x: number; y: number } | null>(null);
  const cancelled = useSharedValue(false);
  const gesture = useMemo(() => {
    const cancelDrag = () => {
      'worklet';
      const start = drag.value;
      if (!start) return;
      cancelled.value = true;
      crop.value = start.startCrop;
    };

    return Gesture.Pan()
      .enabled(!disabled)
      .minDistance(0)
      .maxPointers(1)
      .onBegin((event) => {
        'worklet';
        if (Number.isFinite(event.absoluteX) && Number.isFinite(event.absoluteY)) {
          origin.value = { x: event.absoluteX, y: event.absoluteY };
        }
      })
      .onStart(() => {
        'worklet';
        drag.value = {
          startCrop: crop.value,
          frameWidth,
          frameHeight,
          minWidth,
          minHeight,
          bounds,
          ratio,
        };
        cancelled.value = false;
        scheduleOnRN(onDragStateChange, true);
      })
      .onTouchesDown((event) => {
        'worklet';
        if (event.numberOfTouches > 1) {
          origin.value = null;
          cancelDrag();
          return;
        }
        const touch = event.changedTouches?.[0];
        if (
          event.numberOfTouches === 1 &&
          touch &&
          Number.isFinite(touch.absoluteX) &&
          Number.isFinite(touch.absoluteY)
        ) {
          origin.value = { x: touch.absoluteX, y: touch.absoluteY };
        }
      })
      .onUpdate((event) => {
        'worklet';
        if (event.numberOfPointers > 1) {
          cancelDrag();
          return;
        }
        const start = drag.value;
        if (!start || cancelled.value) return;
        const dx =
          origin.value && Number.isFinite(event.absoluteX)
            ? event.absoluteX - origin.value.x
            : event.translationX;
        const dy =
          origin.value && Number.isFinite(event.absoluteY)
            ? event.absoluteY - origin.value.y
            : event.translationY;
        crop.value = moveCrop(
          start.startCrop,
          handle,
          dx / start.frameWidth,
          dy / start.frameHeight,
          start.minWidth,
          start.minHeight,
          start.bounds,
          start.ratio,
        );
      })
      .onEnd((_event, success) => {
        'worklet';
        if (success && drag.value && !cancelled.value) scheduleOnRN(onChange, crop.value);
      })
      .onFinalize((_event, success) => {
        'worklet';
        origin.value = null;
        const start = drag.value;
        if (!start) return;
        if (!success || cancelled.value) crop.value = start.startCrop;
        drag.value = null;
        scheduleOnRN(onDragStateChange, false);
      });
  }, [
    bounds,
    cancelled,
    crop,
    disabled,
    drag,
    frameHeight,
    frameWidth,
    handle,
    minHeight,
    minWidth,
    onChange,
    onDragStateChange,
    origin,
    ratio,
  ]);
  const style = useAnimatedStyle(() => {
    const { x, y, width, height } = crop.value;
    if (handle === 'move')
      return {
        left: x * frameWidth,
        top: y * frameHeight,
        width: width * frameWidth,
        height: height * frameHeight,
      };
    const horizontal = handle.includes('left')
      ? x
      : handle.includes('right')
        ? x + width
        : x + width / 2;
    const vertical = handle.includes('top')
      ? y
      : handle.includes('bottom')
        ? y + height
        : y + height / 2;
    return {
      left: Math.max(
        0,
        Math.min(frameWidth - TARGET_SIZE, horizontal * frameWidth - TARGET_SIZE / 2),
      ),
      top: Math.max(
        0,
        Math.min(frameHeight - TARGET_SIZE, vertical * frameHeight - TARGET_SIZE / 2),
      ),
      width: TARGET_SIZE,
      height: TARGET_SIZE,
    };
  });
  const adjustmentDisabled = disabled || isDragging;
  const adjust = (increment: boolean) => {
    if (adjustmentDisabled) return;
    const delta = increment ? 0.02 : -0.02;
    const next = moveCrop(crop.value, handle, delta, delta, minWidth, minHeight, bounds, ratio);
    crop.value = next;
    onChange(next);
  };
  return (
    <GestureDetector gesture={gesture}>
      <Animated.View
        accessible={Boolean(label)}
        accessibilityLabel={label}
        accessibilityRole={label ? 'adjustable' : undefined}
        accessibilityState={{ disabled: adjustmentDisabled }}
        accessibilityValue={
          label && value !== undefined
            ? { min: 0, max: 100, now: Math.round(value * 100) }
            : undefined
        }
        accessibilityActions={label ? [{ name: 'increment' }, { name: 'decrement' }] : undefined}
        onAccessibilityAction={({ nativeEvent }) => adjust(nativeEvent.actionName === 'increment')}
        className={
          handle === 'move'
            ? 'absolute border border-constant-white'
            : 'absolute items-center justify-center'
        }
        style={style}
      >
        {handle === 'move' ? <CropGrid /> : null}
      </Animated.View>
    </GestureDetector>
  );
}

function CropGrid() {
  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      {[1 / 3, 2 / 3].map((fraction) => (
        <View key={fraction} style={StyleSheet.absoluteFill}>
          <View
            className="absolute inset-y-0 w-px bg-constant-white/40"
            style={{ left: `${fraction * 100}%` }}
          />
          <View
            className="absolute inset-x-0 h-px bg-constant-white/40"
            style={{ top: `${fraction * 100}%` }}
          />
        </View>
      ))}
      {Object.entries(CORNER_CLASSES).map(([corner, classes]) => (
        <View key={corner} className={`absolute size-5 ${classes.placement}`}>
          <View className={`absolute inset-0 border-constant-black/60 ${classes.outline}`} />
          <View className={`absolute inset-0 border-constant-white ${classes.stroke}`} />
        </View>
      ))}
    </View>
  );
}

const CORNER_CLASSES = {
  'top-left': {
    placement: 'left-0 top-0',
    outline: 'border-l-4 border-t-4',
    stroke: 'border-l-2 border-t-2',
  },
  'top-right': {
    placement: 'right-0 top-0',
    outline: 'border-r-4 border-t-4',
    stroke: 'border-r-2 border-t-2',
  },
  'bottom-left': {
    placement: 'left-0 bottom-0',
    outline: 'border-l-4 border-b-4',
    stroke: 'border-l-2 border-b-2',
  },
  'bottom-right': {
    placement: 'right-0 bottom-0',
    outline: 'border-r-4 border-b-4',
    stroke: 'border-r-2 border-b-2',
  },
} as const;
