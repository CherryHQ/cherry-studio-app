import {
  Canvas,
  ImageShader,
  Rect,
  Shader,
  Skia,
  type SkImage,
  type SkRuntimeEffect,
} from '@shopify/react-native-skia';
import { memo, useMemo, useState } from 'react';
import { useDerivedValue } from 'react-native-reanimated';
import { createShareable, UIRuntimeId } from 'react-native-worklets';
import { useResolveClassNames, useUniwind } from 'uniwind';

import type { BottomTabBarLensFrameProps } from './bottom-tab-bar-lens-frame.types';
import {
  getBottomTabBarLoupeEffect,
  LOUPE_CANVAS_BLEED_X,
  LOUPE_CANVAS_BLEED_Y,
  LOUPE_DRAW_THRESHOLD,
} from './bottom-tab-bar-loupe-shader';

const ZERO_COLOR = new Float32Array([0, 0, 0, 0]);

function resolveSkiaColor(value: unknown): Float32Array {
  if (typeof value !== 'string' || value.length === 0) {
    return ZERO_COLOR;
  }
  try {
    return Skia.Color(value);
  } catch {
    return ZERO_COLOR;
  }
}

type BottomTabBarLoupeCanvasProps = BottomTabBarLensFrameProps & {
  effect: SkRuntimeEffect;
  iconSnapshot: SkImage;
};

type LoupeLayout = {
  colors: Record<string, Float32Array | number>;
  pillHeight: number;
  pillWidth: number;
  rowHeight: number;
};

type LoupeUniformCache = {
  layout: LoupeLayout;
  lp: number;
  px: number;
  vx: number;
  stretch: number;
  uniforms: ReturnType<typeof makeLoupeUniforms>;
};

function makeLoupeUniforms(
  { colors, pillHeight, pillWidth, rowHeight }: LoupeLayout,
  lp: number,
  px: number,
  vx: number,
  stretch: number,
) {
  'worklet';
  const scaleX = (1 + lp * 0.16) * (1 + stretch);
  const scaleY = 1 + lp * 0.14;
  return {
    ...colors,
    uCenter: [LOUPE_CANVAS_BLEED_X + px + pillWidth / 2, LOUPE_CANVAS_BLEED_Y + rowHeight / 2],
    uHalfSize: [(pillWidth * scaleX) / 2, (pillHeight * scaleY) / 2],
    uLensProgress: lp,
    uVelocity: Math.max(-1, Math.min(1, vx / 1600)),
  };
}

function BottomTabBarLoupeCanvas({
  effect,
  iconSnapshot,
  lensProgress,
  pillHeight,
  pillWidth,
  pillX,
  rowHeight,
  rowWidth,
  testID,
  velocityX,
  velocityStretch,
}: BottomTabBarLoupeCanvasProps) {
  const { theme } = useUniwind();
  const isDark = theme === 'dark';

  const { backgroundColor: lightRestingToken } = useResolveClassNames('bg-secondary-active/75');
  const { backgroundColor: darkRestingToken } = useResolveClassNames('bg-secondary-active');
  const { backgroundColor: cardToken } = useResolveClassNames('bg-card');
  const { backgroundColor: popoverToken } = useResolveClassNames('bg-popover');
  const { color: foregroundToken } = useResolveClassNames('text-foreground');
  const { backgroundColor: backgroundToken } = useResolveClassNames('bg-background');

  const colors = useMemo(
    () => ({
      uBarBg: resolveSkiaColor(backgroundToken),
      uGlassTint: resolveSkiaColor(isDark ? popoverToken : cardToken),
      uIsDark: isDark ? 1 : 0,
      uRestingFill: resolveSkiaColor(isDark ? darkRestingToken : lightRestingToken),
      uRimColor: resolveSkiaColor(isDark ? foregroundToken : cardToken),
      uShadowColor: resolveSkiaColor(isDark ? backgroundToken : foregroundToken),
    }),
    [
      backgroundToken,
      cardToken,
      darkRestingToken,
      foregroundToken,
      isDark,
      lightRestingToken,
      popoverToken,
    ],
  );

  const canvasWidth = rowWidth + LOUPE_CANVAS_BLEED_X * 2;
  const canvasHeight = rowHeight + LOUPE_CANVAS_BLEED_Y * 2;

  const layout = useMemo(
    () => ({ colors, pillHeight, pillWidth, rowHeight }),
    [colors, pillHeight, pillWidth, rowHeight],
  );
  const [uniformCache] = useState(() =>
    createShareable<LoupeUniformCache | null>(UIRuntimeId, null),
  );
  // Keep both the cached object and its identity on the UI runtime between mapper runs.
  const uniforms = useDerivedValue(() => {
    const lp = lensProgress.get();
    const px = pillX.get();
    const vx = velocityX.get();
    const stretch = velocityStretch.get();
    const previous = uniformCache.isHost ? uniformCache.value : null;
    if (
      previous?.layout === layout &&
      previous.lp === lp &&
      previous.px === px &&
      previous.vx === vx &&
      previous.stretch === stretch
    ) {
      return previous.uniforms;
    }
    const next = makeLoupeUniforms(layout, lp, px, vx, stretch);
    if (uniformCache.isHost) {
      uniformCache.value = { layout, lp, px, vx, stretch, uniforms: next };
    }
    return next;
  });

  const rect = useDerivedValue(() => {
    const { uCenter, uHalfSize, uLensProgress } = uniforms.get();
    const [centerX] = uCenter;
    const [halfWidth] = uHalfSize;
    const rectX = Math.max(0, Math.min(canvasWidth, centerX - halfWidth - LOUPE_CANVAS_BLEED_X));
    const right = Math.max(0, Math.min(canvasWidth, centerX + halfWidth + LOUPE_CANVAS_BLEED_X));
    const rectWidth = uLensProgress <= LOUPE_DRAW_THRESHOLD ? 0 : right - rectX;
    return { x: rectX, y: 0, width: rectWidth, height: canvasHeight };
  });

  return (
    // The surface stays aligned with the UIKit strip. Only the draw bounds move with the pill.
    <Canvas
      pointerEvents="none"
      style={{
        height: canvasHeight,
        left: -LOUPE_CANVAS_BLEED_X,
        position: 'absolute',
        top: -LOUPE_CANVAS_BLEED_Y,
        width: canvasWidth,
      }}
      testID={testID}
    >
      <Rect rect={rect}>
        <Shader source={effect} uniforms={uniforms}>
          <ImageShader
            fit="fill"
            height={rowHeight}
            image={iconSnapshot}
            tx="decal"
            ty="decal"
            width={rowWidth}
            x={LOUPE_CANVAS_BLEED_X}
            y={LOUPE_CANVAS_BLEED_Y}
          />
        </Shader>
      </Rect>
    </Canvas>
  );
}

/**
 * GPU-accelerated Skia SkSL Liquid Glass loupe overlay for `BottomTabBar`.
 * The fixed surface has no idle redraw loop at rest. It unmounts when the bar is hidden,
 * the indicator is suppressed, or Reduced Motion is enabled.
 */
export const BottomTabBarLensFrame = memo(function BottomTabBarLensFrame(
  props: BottomTabBarLensFrameProps,
) {
  if (!props.enabled || props.rowWidth <= 0 || !props.iconSnapshot) {
    return null;
  }

  const effect = getBottomTabBarLoupeEffect();
  if (!effect) return null;
  return <BottomTabBarLoupeCanvas {...props} effect={effect} iconSnapshot={props.iconSnapshot} />;
});
