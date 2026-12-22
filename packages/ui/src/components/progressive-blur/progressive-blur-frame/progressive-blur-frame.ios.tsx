import { liquidMaterialCapabilities } from '../../../../../../modules/liquid-material';
import type { ProgressiveBlurFrameProps } from './progressive-blur-frame.types';
import { ProgressiveBlurTintVeil } from './progressive-blur-tint-veil';

/**
 * iOS progressive blur overlay adapter.
 *
 * Strictly avoids synthetic stacked `BlurView` overlays:
 * - On **iOS 26+**, Apple's official UIKit `UIScrollEdgeEffect` (driven by
 *   `ProgressiveBlur.Target(navigationBarTopEdge)` or `ProgressiveBlur.EdgeContainer`)
 *   renders native variable blur directly on the `UIScrollView`, so this overlay returns `null`.
 * - On **iOS < 26**, degrades cleanly to a six-stop semantic eased surface gradient.
 */
export function ProgressiveBlurFrame({
  edge,
  fallbackSurfaceStops,
  solidFraction,
  style,
  testID,
}: ProgressiveBlurFrameProps) {
  if (liquidMaterialCapabilities.supportsNativeScrollEdgeEffects) {
    return null;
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
