import { useUniwind } from 'uniwind';

import { ProgressiveBlurFrame } from './progressive-blur-frame/progressive-blur-frame';
import type {
  ProgressiveBlurBand,
  ProgressiveBlurEdge,
  ProgressiveBlurProps,
} from './progressive-blur.types';

const DEFAULT_SOLID_FRACTION = 0.62;
const DEFAULT_ANDROID_BLUR_INTENSITY = 24;
const DEFAULT_ANDROID_BLUR_REDUCTION_FACTOR = 2;

// Stacked iOS bands accumulate blur toward the anchored edge without CALayer.mask,
// which would force offscreen rendering and break UIVisualEffectView's backdrop sampling.
const DEFAULT_IOS_BLUR_BANDS: readonly ProgressiveBlurBand[] = [
  { ratio: 1, intensity: 9 },
  { ratio: 0.72, intensity: 9 },
  { ratio: 0.46, intensity: 9 },
  { ratio: 0.22, intensity: 9 },
];

function resolveMaskGradient(edge: ProgressiveBlurEdge, solidFraction: number): string {
  const solidPercent = Math.round(Math.min(1, Math.max(0, solidFraction)) * 100);
  return edge === 'top'
    ? `linear-gradient(to bottom, black 0%, black ${solidPercent}%, transparent 100%)`
    : `linear-gradient(to bottom, transparent 0%, black ${100 - solidPercent}%, black 100%)`;
}

/**
 * Edge-anchored progressive blur. iOS accumulates stacked translucent blur bands without
 * offscreen masking; Android masks one live `BlurView` with a matching directional gradient.
 */
export function ProgressiveBlur({
  androidBlurReductionFactor = DEFAULT_ANDROID_BLUR_REDUCTION_FACTOR,
  androidIntensity = DEFAULT_ANDROID_BLUR_INTENSITY,
  blurTarget,
  edge,
  iosBands = DEFAULT_IOS_BLUR_BANDS,
  solidFraction = DEFAULT_SOLID_FRACTION,
  style,
  testID,
}: ProgressiveBlurProps) {
  const { theme } = useUniwind();
  const tint = theme === 'dark' ? 'systemUltraThinMaterialDark' : 'systemUltraThinMaterialLight';

  return (
    <ProgressiveBlurFrame
      androidBlurReductionFactor={androidBlurReductionFactor}
      androidIntensity={androidIntensity}
      blurTarget={blurTarget}
      edge={edge}
      iosBands={iosBands}
      maskGradient={resolveMaskGradient(edge, solidFraction)}
      style={style}
      testID={testID}
      tint={tint}
    />
  );
}
