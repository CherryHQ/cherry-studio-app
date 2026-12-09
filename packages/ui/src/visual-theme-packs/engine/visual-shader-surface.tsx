import { Canvas, Fill, Shader, type SkRuntimeEffect } from '@shopify/react-native-skia';
import { useCallback, useMemo, useState } from 'react';
import {
  type LayoutChangeEvent,
  type StyleProp,
  StyleSheet,
  View,
  type ViewStyle,
} from 'react-native';
import type { DerivedValue } from 'react-native-reanimated';

export type ShaderRenderSize = Readonly<{
  height: number;
  width: number;
}>;

export type VisualShaderUniformRecord = Readonly<Record<string, number | readonly number[]>>;

export type ShaderSurfaceLayout = Readonly<{
  canvasSize: ShaderRenderSize;
  canvasStyle: StyleProp<ViewStyle>;
  fixedSize?: ShaderRenderSize;
  onLayout?: (event: LayoutChangeEvent) => void;
}>;

/**
 * Tracks container layout (or fixed dimensions) and half-resolution upscaling geometry so callers
 * can pass reactive `useDerivedValue` uniforms directly to `VisualShaderSurface`.
 */
export function useShaderSurfaceSize({
  fixedSize,
  freezeSize = false,
  resolutionScale = 1,
}: {
  fixedSize?: ShaderRenderSize;
  freezeSize?: boolean;
  resolutionScale?: number;
} = {}): ShaderSurfaceLayout {
  const [measured, setMeasured] = useState<ShaderRenderSize>({ height: 0, width: 0 });

  const handleLayout = useCallback(
    (event: LayoutChangeEvent) => {
      if (freezeSize) return;
      const nextWidth = Math.round(event.nativeEvent.layout.width);
      const nextHeight = Math.round(event.nativeEvent.layout.height);
      setMeasured((current) =>
        current.width === nextWidth && current.height === nextHeight
          ? current
          : { height: nextHeight, width: nextWidth },
      );
    },
    [freezeSize],
  );

  const boxSize = fixedSize ?? measured;
  const clampedScale = Math.max(0.25, Math.min(1, resolutionScale));
  const canvasSize = useMemo<ShaderRenderSize>(() => {
    if (boxSize.width <= 0 || boxSize.height <= 0) return { height: 0, width: 0 };
    return {
      height: Math.max(1, Math.round(boxSize.height * clampedScale)),
      width: Math.max(1, Math.round(boxSize.width * clampedScale)),
    };
  }, [boxSize.height, boxSize.width, clampedScale]);

  const canvasStyle = useMemo<StyleProp<ViewStyle>>(() => {
    if (canvasSize.width <= 0 || canvasSize.height <= 0) return StyleSheet.absoluteFill;
    if (clampedScale >= 0.999) {
      return {
        height: canvasSize.height,
        left: 0,
        position: 'absolute',
        top: 0,
        width: canvasSize.width,
      };
    }
    const scaleX = boxSize.width / canvasSize.width;
    const scaleY = boxSize.height / canvasSize.height;
    return {
      height: canvasSize.height,
      left: 0,
      position: 'absolute',
      top: 0,
      transform: [
        { translateX: (boxSize.width - canvasSize.width) * 0.5 },
        { translateY: (boxSize.height - canvasSize.height) * 0.5 },
        { scaleX },
        { scaleY },
      ],
      width: canvasSize.width,
    };
  }, [boxSize.height, boxSize.width, canvasSize.height, canvasSize.width, clampedScale]);

  return {
    canvasSize,
    canvasStyle,
    fixedSize,
    onLayout: fixedSize ? undefined : handleLayout,
  };
}

/**
 * Renders an SkSL RuntimeEffect inside a single non-interactive Skia Canvas, using pre-computed
 * surface geometry and a UI-thread `DerivedValue` uniform record.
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
  const { canvasSize, canvasStyle, fixedSize, onLayout } = surface;

  return (
    <View
      onLayout={onLayout}
      pointerEvents="none"
      style={[fixedSize ?? StyleSheet.absoluteFill, style]}
      testID={testID}
    >
      {effect && canvasSize.width > 0 && canvasSize.height > 0 ? (
        <Canvas pointerEvents="none" style={canvasStyle}>
          <Fill>
            <Shader source={effect} uniforms={uniforms} />
          </Fill>
        </Canvas>
      ) : null}
    </View>
  );
}
