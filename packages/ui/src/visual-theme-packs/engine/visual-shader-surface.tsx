import {
  Canvas,
  Fill,
  Group,
  Shader,
  type SkRuntimeEffect,
  type SkSize,
} from '@shopify/react-native-skia';
import { useEffect } from 'react';
import { type StyleProp, StyleSheet, View, type ViewStyle } from 'react-native';
import { type DerivedValue, type SharedValue, useSharedValue } from 'react-native-reanimated';

export type ShaderRenderSize = Readonly<{
  height: number;
  width: number;
}>;

export type ShaderResolutionScale = 0.5 | 1;

export type VisualShaderUniformRecord = Readonly<Record<string, number | readonly number[]>>;

export type ShaderSurfaceLayout = Readonly<{
  fixedSize?: ShaderRenderSize;
  logicalScale: number;
  resolutionScale: ShaderResolutionScale;
  size: SharedValue<SkSize>;
}>;

const HALF_RES_CANVAS_STYLE: ViewStyle = {
  height: '50%',
  left: '25%',
  position: 'absolute',
  top: '25%',
  transform: [{ scale: 2 }],
  width: '50%',
};

const HALF_RES_CONTENT_TRANSFORM = [{ scale: 0.5 }];

/**
 * Tracks container layout (or fixed dimensions) on the UI thread via Skia's `Canvas.onSize`
 * and half-resolution upscaling geometry with zero React `setState` re-renders.
 */
export function useShaderSurfaceSize({
  fixedSize,
  resolutionScale = 0.5,
}: {
  fixedSize?: ShaderRenderSize;
  resolutionScale?: ShaderResolutionScale;
} = {}): ShaderSurfaceLayout {
  const logicalScale = 1 / resolutionScale;
  const initialWidth = fixedSize ? fixedSize.width * resolutionScale : 0;
  const initialHeight = fixedSize ? fixedSize.height * resolutionScale : 0;
  const size = useSharedValue<SkSize>({
    height: initialHeight,
    width: initialWidth,
  });

  useEffect(() => {
    if (!fixedSize) return;
    size.set({
      height: fixedSize.height * resolutionScale,
      width: fixedSize.width * resolutionScale,
    });
  }, [fixedSize, fixedSize?.height, fixedSize?.width, resolutionScale, size]);

  return {
    fixedSize,
    logicalScale,
    resolutionScale,
    size,
  };
}

/**
 * Renders an SkSL RuntimeEffect inside a single non-interactive Skia Canvas, using UI-thread
 * `Canvas.onSize` geometry and a `DerivedValue` uniform record.
 */
export function VisualShaderSurface({
  effect,
  style,
  surface,
  testID,
  uniforms,
}: {
  effect: SkRuntimeEffect | null;
  style?: StyleProp<ViewStyle>;
  surface: ShaderSurfaceLayout;
  testID?: string;
  uniforms: DerivedValue<VisualShaderUniformRecord>;
}) {
  const { fixedSize, resolutionScale, size } = surface;
  const isHalfRes = resolutionScale === 0.5;

  return (
    <View
      pointerEvents="none"
      style={[fixedSize ?? StyleSheet.absoluteFill, style]}
      testID={testID}
    >
      {effect ? (
        <Canvas
          onSize={fixedSize ? undefined : size}
          pointerEvents="none"
          style={isHalfRes ? HALF_RES_CANVAS_STYLE : StyleSheet.absoluteFill}
        >
          {isHalfRes ? (
            <Group transform={HALF_RES_CONTENT_TRANSFORM}>
              <Fill>
                <Shader source={effect} uniforms={uniforms} />
              </Fill>
            </Group>
          ) : (
            <Fill>
              <Shader source={effect} uniforms={uniforms} />
            </Fill>
          )}
        </Canvas>
      ) : null}
    </View>
  );
}
