import { useUniwind } from 'uniwind';

import {
  LiquidBackdropScope,
  LiquidBackdropTargetBoundary,
  useLiquidBackdropId,
  useLiquidScopeBackdropId,
} from '../../utils/liquid-backdrop-context';
import { ProgressiveBlurEdgeContainerFrame } from './progressive-blur-edge-container-frame/progressive-blur-edge-container-frame';
import { ProgressiveBlurFrame } from './progressive-blur-frame/progressive-blur-frame';
import type { ProgressiveBlurGradientStops } from './progressive-blur-frame/progressive-blur-frame.types';
import { ProgressiveBlurTargetFrame } from './progressive-blur-target-frame/progressive-blur-target-frame';
import type {
  ProgressiveBlurEdge,
  ProgressiveBlurEdgeContainerProps,
  ProgressiveBlurProps,
  ProgressiveBlurScopeProps,
  ProgressiveBlurSurface,
  ProgressiveBlurTargetProps,
  ProgressiveBlurTintStrength,
} from './progressive-blur.types';

const DEFAULT_SOLID_FRACTION = 0.48;
const DEFAULT_ANDROID_BLUR_RADIUS = 26;

// Delicate tint weights so Android GPU frosted blur lets blurred color and motion softly glow
// through rather than burying the blur beneath opaque paint.
const TINT_OPACITY_BY_STRENGTH: Record<ProgressiveBlurTintStrength, number> = {
  none: 0,
  subtle: 0.24,
  regular: 0.42,
  strong: 0.56,
};

type SurfaceSpec = {
  readonly baseClassName: string;
  readonly fallback: ProgressiveBlurGradientStops;
};

// Static literal utility classes so Uniwind / Tailwind v4 extracts every token stop.
const SURFACE_SPECS: Record<ProgressiveBlurSurface, SurfaceSpec> = {
  background: {
    baseClassName: 'bg-background',
    fallback: [
      'bg-background',
      'bg-background/95',
      'bg-background/75',
      'bg-background/45',
      'bg-background/15',
      'bg-background/0',
    ],
  },
  'chat-background': {
    baseClassName: 'bg-chat-background',
    fallback: [
      'bg-chat-background',
      'bg-chat-background/95',
      'bg-chat-background/75',
      'bg-chat-background/45',
      'bg-chat-background/15',
      'bg-chat-background/0',
    ],
  },
  popover: {
    baseClassName: 'bg-popover',
    fallback: [
      'bg-popover',
      'bg-popover/95',
      'bg-popover/75',
      'bg-popover/45',
      'bg-popover/15',
      'bg-popover/0',
    ],
  },
  sidebar: {
    baseClassName: 'bg-sidebar',
    fallback: [
      'bg-sidebar',
      'bg-sidebar/95',
      'bg-sidebar/75',
      'bg-sidebar/45',
      'bg-sidebar/15',
      'bg-sidebar/0',
    ],
  },
};

function resolveSurface(surface: ProgressiveBlurSurface, isDark: boolean): ProgressiveBlurSurface {
  // Light-mode sidebar uses `background` rather than `sidebar` across the app shell.
  if (surface === 'sidebar' && !isDark) return 'background';
  return surface;
}

function clampFraction(value: number): number {
  return Math.min(1, Math.max(0, value));
}

function resolveMaskGradient(edge: ProgressiveBlurEdge, solidFraction: number): string {
  const solidPercent = Math.round(solidFraction * 100);
  return edge === 'top'
    ? `linear-gradient(to bottom, black 0%, black ${solidPercent}%, transparent 100%)`
    : `linear-gradient(to bottom, transparent 0%, black ${100 - solidPercent}%, black 100%)`;
}

function ProgressiveBlurRoot({
  androidBlurRadius = DEFAULT_ANDROID_BLUR_RADIUS,
  backdropId: backdropIdProp,
  edge,
  solidFraction = DEFAULT_SOLID_FRACTION,
  style,
  surface = 'background',
  testID,
  tintStrength = 'regular',
}: ProgressiveBlurProps) {
  const { theme } = useUniwind();
  const scopedBackdropId = useLiquidBackdropId();
  const isDark = theme === 'dark';
  const clampedFraction = clampFraction(solidFraction);
  const surfaceSpec = SURFACE_SPECS[resolveSurface(surface, isDark)];

  return (
    <ProgressiveBlurFrame
      backdropId={backdropIdProp ?? scopedBackdropId}
      blurRadius={androidBlurRadius}
      edge={edge}
      fallbackSurfaceStops={surfaceSpec.fallback}
      maskGradient={resolveMaskGradient(edge, clampedFraction)}
      solidFraction={clampedFraction}
      style={style}
      surfaceClassName={surfaceSpec.baseClassName}
      testID={testID}
      tintOpacity={TINT_OPACITY_BY_STRENGTH[tintStrength]}
    />
  );
}

function ProgressiveBlurScope({ backdropId, children }: ProgressiveBlurScopeProps) {
  return <LiquidBackdropScope backdropId={backdropId}>{children}</LiquidBackdropScope>;
}

function ProgressiveBlurTarget({
  backdropId: backdropIdProp,
  children,
  ...props
}: ProgressiveBlurTargetProps) {
  const scopedBackdropId = useLiquidScopeBackdropId();
  return (
    <ProgressiveBlurTargetFrame {...props} backdropId={backdropIdProp ?? scopedBackdropId}>
      <LiquidBackdropTargetBoundary backdropId={backdropIdProp}>
        {children}
      </LiquidBackdropTargetBoundary>
    </ProgressiveBlurTargetFrame>
  );
}

function ProgressiveBlurEdgeContainer({
  backdropId: backdropIdProp,
  ...props
}: ProgressiveBlurEdgeContainerProps) {
  const scopedBackdropId = useLiquidBackdropId();
  return (
    <ProgressiveBlurEdgeContainerFrame {...props} backdropId={backdropIdProp ?? scopedBackdropId} />
  );
}

/**
 * Edge-anchored progressive optical blur built on `@cherrystudio/liquid-material`.
 *
 * - **iOS 26+**: uses official UIKit `UIScrollEdgeEffect` via `ProgressiveBlur.Target`
 *   (`navigationBarTopEdge`) and `ProgressiveBlur.EdgeContainer`
 *   (`UIScrollEdgeElementContainerInteraction`) with zero synthetic stacked `BlurView`s.
 * - **iOS < 26**: degrades cleanly to a six-stop semantic surface gradient.
 * - **Android API 31+**: renders pure-GPU `LiquidEdgeBlurView` (`RenderNode` + `RenderEffect` +
 *   AGSL `smoothstep` on API 33+) sampling a sibling `ProgressiveBlur.Target`.
 */
export const ProgressiveBlur = Object.assign(ProgressiveBlurRoot, {
  EdgeContainer: ProgressiveBlurEdgeContainer,
  Scope: ProgressiveBlurScope,
  Target: ProgressiveBlurTarget,
});

export { useProgressiveBlurRescan } from '../../utils/liquid-backdrop-context';
export type {
  ProgressiveBlurEdge,
  ProgressiveBlurEdgeContainerProps,
  ProgressiveBlurEffectStyle,
  ProgressiveBlurProps,
  ProgressiveBlurScopeProps,
  ProgressiveBlurSurface,
  ProgressiveBlurTargetProps,
  ProgressiveBlurTintStrength,
} from './progressive-blur.types';
