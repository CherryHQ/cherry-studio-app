import {
  Canvas,
  ImageShader,
  Rect,
  Shader,
  Skia,
  type SkImage,
  type SkRuntimeEffect,
} from '@shopify/react-native-skia';
import { useMemo } from 'react';
import { useDerivedValue } from 'react-native-reanimated';
import { useResolveClassNames, useUniwind } from 'uniwind';

import type { BottomTabBarLensFrameProps } from './bottom-tab-bar-lens-frame.types';
import {
  getBottomTabBarLoupeEffect,
  LOUPE_CANVAS_BLEED_X,
  LOUPE_CANVAS_BLEED_Y,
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

function BottomTabBarLoupeCanvas({
  effect,
  iconSnapshot,
  lensProgress,
  pillHeight,
  pillWidth,
  pillX,
  rowHeight,
  rowWidth,
  showIndicator,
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
      barBg: resolveSkiaColor(backgroundToken),
      glassTint: resolveSkiaColor(isDark ? popoverToken : cardToken),
      isDark: isDark ? 1 : 0,
      restingFill: resolveSkiaColor(isDark ? darkRestingToken : lightRestingToken),
      rimColor: resolveSkiaColor(isDark ? foregroundToken : cardToken),
      shadowColor: resolveSkiaColor(isDark ? backgroundToken : foregroundToken),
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

  const uniforms = useDerivedValue(() => {
    const lp = showIndicator ? (lensProgress?.get() ?? 0) : 0;
    const stretch = velocityStretch?.get() ?? 0;
    const px = pillX?.get() ?? 0;
    const vx = velocityX?.get() ?? 0;
    const scaleX = (1 + lp * 0.16) * (1 + stretch);
    const scaleY = 1 + lp * 0.14;
    const centerX = LOUPE_CANVAS_BLEED_X + px + pillWidth / 2;
    const centerY = LOUPE_CANVAS_BLEED_Y + rowHeight / 2;
    return {
      uBarBg: colors.barBg,
      uCenter: [centerX, centerY],
      uGlassTint: colors.glassTint,
      uHalfSize: [(pillWidth * scaleX) / 2, (pillHeight * scaleY) / 2],
      uIsDark: colors.isDark,
      uLensProgress: lp,
      uRestingFill: colors.restingFill,
      uRimColor: colors.rimColor,
      uShadowColor: colors.shadowColor,
      uVelocity: Math.max(-1, Math.min(1, vx / 1600)),
    };
  }, [
    colors,
    lensProgress,
    pillHeight,
    pillWidth,
    pillX,
    rowHeight,
    showIndicator,
    velocityStretch,
    velocityX,
  ]);

  return (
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
      <Rect height={canvasHeight} width={canvasWidth} x={0} y={0}>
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
 * Zero GPU draw work at rest (`uLensProgress <= 0.002`), then drives analytic capsule
 * SDF, curved-edge Snell refraction, RGB chromatic dispersion, Fresnel specular rim,
 * and floating shadow directly from UI-thread Reanimated shared values at 120Hz.
 */
export function BottomTabBarLensFrame(props: BottomTabBarLensFrameProps) {
  const effect = useMemo(() => getBottomTabBarLoupeEffect(), []);

  if (
    !props.showIndicator ||
    props.rowWidth <= 0 ||
    !props.iconSnapshot ||
    !effect ||
    !props.lensProgress ||
    !props.pillX ||
    !props.velocityX ||
    !props.velocityStretch
  ) {
    return null;
  }

  return <BottomTabBarLoupeCanvas {...props} effect={effect} iconSnapshot={props.iconSnapshot} />;
}
