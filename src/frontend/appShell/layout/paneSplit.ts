import type { FoldRegion } from './FoldRegion';

/** A fold running across the window rather than down it. */
export function isAcross(fold: FoldRegion) {
  return fold.width > fold.height;
}
