import { useEffect } from 'react';
import { Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import {
  cancelAnimation,
  createAnimatedComponent,
  useAnimatedProps,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import Svg, { Defs, Mask, Rect } from 'react-native-svg';

import { duration, easing } from '../../../motion';
import { useLiveReducedMotion } from '../../../motion-preferences';
import { useThemeColor } from '../../../utils/use-theme-color';
import type { SpotlightOverlayProps } from '../feature-guide.types';

const AnimatedRect = createAnimatedComponent(Rect);
const cutoutMotion = { duration: duration.base, easing: easing.settle };

/**
 * Full-screen scrim cutout driven on the UI thread via Reanimated + SVG Mask.
 * The SVG itself ignores pointer events; four transparent blocker strips surround
 * the cutout so `allowTargetPress` forwards touches straight to the real control.
 */
export function SpotlightOverlay({
  allowTargetPress,
  onBackdropPress,
  onTargetPress,
  rect,
  testID = 'feature-guide-overlay',
}: SpotlightOverlayProps) {
  const { height: viewportHeight, width: viewportWidth } = useWindowDimensions();
  const isReducedMotion = useLiveReducedMotion();
  const [scrimColor, maskVisibleColor, maskCutoutColor] = useThemeColor([
    'scrim',
    'constant-white',
    'constant-black',
  ]);

  const cutoutX = useSharedValue(rect.x);
  const cutoutY = useSharedValue(rect.y);
  const cutoutWidth = useSharedValue(rect.width);
  const cutoutHeight = useSharedValue(rect.height);
  const cutoutRadius = useSharedValue(rect.borderRadius);

  useEffect(() => {
    if (isReducedMotion) {
      cutoutX.set(rect.x);
      cutoutY.set(rect.y);
      cutoutWidth.set(rect.width);
      cutoutHeight.set(rect.height);
      cutoutRadius.set(rect.borderRadius);
      return;
    }

    cutoutX.set(withTiming(rect.x, cutoutMotion));
    cutoutY.set(withTiming(rect.y, cutoutMotion));
    cutoutWidth.set(withTiming(rect.width, cutoutMotion));
    cutoutHeight.set(withTiming(rect.height, cutoutMotion));
    cutoutRadius.set(withTiming(rect.borderRadius, cutoutMotion));

    return () => {
      cancelAnimation(cutoutX);
      cancelAnimation(cutoutY);
      cancelAnimation(cutoutWidth);
      cancelAnimation(cutoutHeight);
      cancelAnimation(cutoutRadius);
    };
  }, [
    cutoutHeight,
    cutoutRadius,
    cutoutWidth,
    cutoutX,
    cutoutY,
    isReducedMotion,
    rect.borderRadius,
    rect.height,
    rect.width,
    rect.x,
    rect.y,
  ]);

  const animatedCutoutProps = useAnimatedProps(() => ({
    height: cutoutHeight.value,
    rx: cutoutRadius.value,
    ry: cutoutRadius.value,
    width: cutoutWidth.value,
    x: cutoutX.value,
    y: cutoutY.value,
  }));

  const clampedTop = Math.max(0, Math.min(rect.y, viewportHeight));
  const clampedBottom = Math.max(clampedTop, Math.min(rect.y + rect.height, viewportHeight));
  const clampedLeft = Math.max(0, Math.min(rect.x, viewportWidth));
  const clampedRight = Math.max(clampedLeft, Math.min(rect.x + rect.width, viewportWidth));
  const cutoutBandHeight = clampedBottom - clampedTop;

  return (
    <View pointerEvents="box-none" style={StyleSheet.absoluteFill} testID={testID}>
      <Svg
        height={viewportHeight}
        pointerEvents="none"
        style={StyleSheet.absoluteFill}
        width={viewportWidth}
      >
        <Defs>
          <Mask id="cherry-feature-guide-mask">
            <Rect
              fill={maskVisibleColor}
              height={viewportHeight}
              width={viewportWidth}
              x={0}
              y={0}
            />
            <AnimatedRect animatedProps={animatedCutoutProps} fill={maskCutoutColor} />
          </Mask>
        </Defs>
        <Rect
          fill={scrimColor}
          height={viewportHeight}
          mask="url(#cherry-feature-guide-mask)"
          width={viewportWidth}
          x={0}
          y={0}
        />
      </Svg>

      <Pressable
        accessibilityElementsHidden
        importantForAccessibility="no"
        onPress={onBackdropPress}
        style={{
          height: clampedTop,
          left: 0,
          position: 'absolute',
          right: 0,
          top: 0,
        }}
      />
      <Pressable
        accessibilityElementsHidden
        importantForAccessibility="no"
        onPress={onBackdropPress}
        style={{
          bottom: 0,
          left: 0,
          position: 'absolute',
          right: 0,
          top: clampedBottom,
        }}
      />
      <Pressable
        accessibilityElementsHidden
        importantForAccessibility="no"
        onPress={onBackdropPress}
        style={{
          height: cutoutBandHeight,
          left: 0,
          position: 'absolute',
          top: clampedTop,
          width: clampedLeft,
        }}
      />
      <Pressable
        accessibilityElementsHidden
        importantForAccessibility="no"
        onPress={onBackdropPress}
        style={{
          height: cutoutBandHeight,
          left: clampedRight,
          position: 'absolute',
          right: 0,
          top: clampedTop,
        }}
      />
      {!allowTargetPress ? (
        <Pressable
          accessibilityElementsHidden
          importantForAccessibility="no"
          onPress={onTargetPress}
          style={{
            height: cutoutBandHeight,
            left: clampedLeft,
            position: 'absolute',
            top: clampedTop,
            width: clampedRight - clampedLeft,
          }}
          testID={`${testID}-cutout`}
        />
      ) : null}
    </View>
  );
}
