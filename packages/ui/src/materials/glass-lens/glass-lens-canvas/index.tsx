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

import {
  getGlassLensEffect,
  GLASS_LENS_BLEED_X,
  GLASS_LENS_BLEED_Y,
  GLASS_LENS_DRAW_THRESHOLD,
} from '../glass-lens-shader';
import type { GlassLensProps } from '../glass-lens.types';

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

type GlassLensUniforms = Record<string, Float32Array | number | number[]>;

type GlassLensUniformCache = {
  colors: Record<string, Float32Array | number>;
  bleedX: number;
  bleedY: number;
  cornerRadius: number;
  magnify: number;
  refract: number;
  dispersion: number;
  idle: boolean;
  cx: number;
  cy: number;
  hw: number;
  hh: number;
  lp: number;
  tg: number;
  tx: number;
  ty: number;
  vx: number;
  uniforms: GlassLensUniforms;
};

type GlassLensRect = {
  height: number;
  width: number;
  x: number;
  y: number;
};

type GlassLensCanvasProps = GlassLensProps & {
  effect: SkRuntimeEffect;
  snapshot: SkImage;
};

function GlassLensCanvasInner({
  bleedX = GLASS_LENS_BLEED_X,
  bleedY = GLASS_LENS_BLEED_Y,
  centerX,
  centerY,
  contentHeight,
  contentWidth,
  cornerRadius = 9999,
  dispersion = 0.55,
  effect,
  halfHeight,
  halfWidth,
  lensProgress,
  magnify = 0.09,
  refract = 6,
  snapshot,
  testID,
  touchGlow,
  touchOffsetX,
  touchOffsetY,
  velocityX,
}: GlassLensCanvasProps) {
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

  const canvasWidth = contentWidth + bleedX * 2;
  const canvasHeight = contentHeight + bleedY * 2;

  const [uniformCache] = useState(() =>
    createShareable<GlassLensUniformCache | null>(UIRuntimeId, null),
  );
  const [rectCache] = useState(() => createShareable<GlassLensRect | null>(UIRuntimeId, null));

  const uniforms = useDerivedValue(() => {
    const lp = lensProgress.get();
    const previous = uniformCache.isHost ? uniformCache.value : null;
    const sameStatic = Boolean(
      previous &&
      previous.colors === colors &&
      previous.bleedX === bleedX &&
      previous.bleedY === bleedY &&
      previous.cornerRadius === cornerRadius &&
      previous.magnify === magnify &&
      previous.refract === refract &&
      previous.dispersion === dispersion,
    );

    if (lp <= GLASS_LENS_DRAW_THRESHOLD) {
      if (sameStatic && previous!.idle) {
        return previous!.uniforms;
      }
      const idleUniforms: GlassLensUniforms = {
        ...colors,
        uCenter: [bleedX, bleedY],
        uCornerRadius: cornerRadius,
        uDispersion: dispersion,
        uHalfSize: [0, 0],
        uLensProgress: 0,
        uMagnify: magnify,
        uRefract: refract,
        uTouch: [0, 0, 0],
        uVelocity: 0,
      };
      if (uniformCache.isHost) {
        uniformCache.value = {
          bleedX,
          bleedY,
          colors,
          cornerRadius,
          cx: 0,
          cy: 0,
          dispersion,
          hh: 0,
          hw: 0,
          idle: true,
          lp: 0,
          magnify,
          refract,
          tg: 0,
          tx: 0,
          ty: 0,
          uniforms: idleUniforms,
          vx: 0,
        };
      }
      return idleUniforms;
    }

    const cx = centerX.get();
    const cy = centerY.get();
    const hw = halfWidth.get();
    const hh = halfHeight.get();
    const tg = touchGlow ? touchGlow.get() : 0;
    const tx = touchOffsetX ? touchOffsetX.get() : 0;
    const ty = touchOffsetY ? touchOffsetY.get() : 0;
    const vx = velocityX ? velocityX.get() : 0;

    if (
      sameStatic &&
      !previous!.idle &&
      previous!.cx === cx &&
      previous!.cy === cy &&
      previous!.hw === hw &&
      previous!.hh === hh &&
      previous!.lp === lp &&
      previous!.tg === tg &&
      previous!.tx === tx &&
      previous!.ty === ty &&
      previous!.vx === vx
    ) {
      return previous!.uniforms;
    }

    const next: GlassLensUniforms = {
      ...colors,
      uCenter: [bleedX + cx, bleedY + cy],
      uCornerRadius: cornerRadius,
      uDispersion: dispersion,
      uHalfSize: [hw, hh],
      uLensProgress: lp,
      uMagnify: magnify,
      uRefract: refract,
      uTouch: [tx, ty, tg],
      uVelocity: Math.max(-1, Math.min(1, vx / 1600)),
    };
    if (uniformCache.isHost) {
      uniformCache.value = {
        bleedX,
        bleedY,
        colors,
        cornerRadius,
        cx,
        cy,
        dispersion,
        hh,
        hw,
        idle: false,
        lp,
        magnify,
        refract,
        tg,
        tx,
        ty,
        uniforms: next,
        vx,
      };
    }
    return next;
  });

  const rect = useDerivedValue(() => {
    const lp = lensProgress.get();
    const previous = rectCache.isHost ? rectCache.value : null;
    let nextX = 0;
    let nextWidth = 0;
    if (lp > GLASS_LENS_DRAW_THRESHOLD) {
      const cx = bleedX + centerX.get();
      const hw = halfWidth.get();
      nextX = Math.max(0, Math.min(canvasWidth, cx - hw - bleedX));
      const right = Math.max(0, Math.min(canvasWidth, cx + hw + bleedX));
      nextWidth = Math.max(0, right - nextX);
    }
    if (
      previous &&
      previous.x === nextX &&
      previous.y === 0 &&
      previous.width === nextWidth &&
      previous.height === canvasHeight
    ) {
      return previous;
    }
    const nextRect: GlassLensRect = { height: canvasHeight, width: nextWidth, x: nextX, y: 0 };
    if (rectCache.isHost) {
      rectCache.value = nextRect;
    }
    return nextRect;
  });

  return (
    <Canvas
      pointerEvents="none"
      style={{
        height: canvasHeight,
        left: -bleedX,
        position: 'absolute',
        top: -bleedY,
        width: canvasWidth,
      }}
      testID={testID}
    >
      <Rect rect={rect}>
        <Shader source={effect} uniforms={uniforms}>
          <ImageShader
            fit="fill"
            height={contentHeight}
            image={snapshot}
            tx="decal"
            ty="decal"
            width={contentWidth}
            x={bleedX}
            y={bleedY}
          />
        </Shader>
      </Rect>
    </Canvas>
  );
}

/**
 * Shared GPU-accelerated Skia SkSL Liquid Glass lens renderer.
 * Zero idle redraws at rest and completely unmounts when disabled or without a snapshot.
 */
export const GlassLensCanvas = memo(function GlassLensCanvas(props: GlassLensProps) {
  if (!props.enabled || props.contentWidth <= 0 || props.contentHeight <= 0 || !props.snapshot) {
    return null;
  }

  const effect = getGlassLensEffect();
  if (!effect) return null;

  return <GlassLensCanvasInner {...props} effect={effect} snapshot={props.snapshot} />;
});
