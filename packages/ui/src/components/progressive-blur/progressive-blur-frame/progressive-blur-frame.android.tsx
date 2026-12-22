import { StyleSheet } from 'react-native';
import { useResolveClassNames } from 'uniwind';

import {
  LiquidEdgeBlurView,
  liquidMaterialCapabilities,
} from '../../../../../../modules/liquid-material';
import { useLiquidBackdropEnabled } from '../../../utils/liquid-backdrop-context';
import type { ProgressiveBlurFrameProps } from './progressive-blur-frame.types';
import { ProgressiveBlurTintVeil } from './progressive-blur-tint-veil';

function AndroidGpuEdgeBlur({
  backdropId,
  blurRadius,
  edge,
  enabled,
  solidFraction,
  style,
  surfaceClassName,
  testID,
  tintOpacity,
}: Pick<
  ProgressiveBlurFrameProps,
  | 'backdropId'
  | 'blurRadius'
  | 'edge'
  | 'solidFraction'
  | 'style'
  | 'surfaceClassName'
  | 'testID'
  | 'tintOpacity'
> & { backdropId: string; enabled: boolean }) {
  const { backgroundColor } = useResolveClassNames(surfaceClassName);
  const NativeEdgeBlur = LiquidEdgeBlurView!;

  return (
    <NativeEdgeBlur
      backdropId={backdropId}
      blurRadius={blurRadius}
      edge={edge}
      enabled={enabled}
      solidFraction={solidFraction}
      style={[StyleSheet.absoluteFill, style]}
      testID={testID}
      tintColor={typeof backgroundColor === 'string' ? backgroundColor : undefined}
      tintOpacity={tintOpacity}
    />
  );
}

/**
 * Android progressive edge blur adapter.
 *
 * On API 31+ with a bound `backdropId`, renders `LiquidEdgeBlurView` (dual-radius GPU
 * `RenderEffect` + AGSL `smoothstep` alpha mask sampling the shared `LiquidBackdropHostView`
 * `RenderNode` with zero CPU Bitmap readback and zero `MaskedView`). On API < 31 or without
 * a bound host, degrades cleanly to a six-stop eased semantic surface gradient.
 */
export function ProgressiveBlurFrame({
  backdropId,
  blurRadius,
  edge,
  fallbackSurfaceStops,
  solidFraction,
  style,
  surfaceClassName,
  testID,
  tintOpacity,
}: ProgressiveBlurFrameProps) {
  const scopeEnabled = useLiquidBackdropEnabled();
  if (
    backdropId &&
    LiquidEdgeBlurView !== null &&
    liquidMaterialCapabilities.supportsAndroidGpuMaterial
  ) {
    return (
      <AndroidGpuEdgeBlur
        backdropId={backdropId}
        blurRadius={blurRadius}
        edge={edge}
        enabled={scopeEnabled}
        solidFraction={solidFraction}
        style={style}
        surfaceClassName={surfaceClassName}
        testID={testID}
        tintOpacity={tintOpacity}
      />
    );
  }

  return (
    <ProgressiveBlurTintVeil
      edge={edge}
      solidFraction={solidFraction}
      stops={fallbackSurfaceStops}
      style={style}
      testID={testID}
    />
  );
}
