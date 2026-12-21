export type AlphaBounds = {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  width: number;
  height: number;
};

export type AlphaAnalysis = {
  width: number;
  height: number;
  /** Fraction of outer border pixels with alpha > ALPHA_BORDER_THRESHOLD. */
  borderOpaqueRatio: number;
  /** Fraction of total pixels with alpha >= ALPHA_FOREGROUND_THRESHOLD. */
  coverageRatio: number;
  /** True when borders are mostly transparent (suitable for bare floating presentation). */
  hasTransparency: boolean;
  /** True when foreground coverage is too low to contain a usable character. */
  isEmpty: boolean;
  bounds: AlphaBounds;
  /** Alpha-weighted horizontal centroid in pixel coordinates `[0, width]`. */
  centroidX: number;
  /** Bottom foreground baseline (`maxY + 1`) in pixel coordinates `[0, height]`. */
  bottomY: number;
};

export type DrawRect = {
  x: number;
  y: number;
  width: number;
  height: number;
};

const ALPHA_BORDER_THRESHOLD = 20;
const ALPHA_FOREGROUND_THRESHOLD = 24;
const MAX_TRANSPARENT_BORDER_RATIO = 0.15;
const MIN_FOREGROUND_COVERAGE = 0.035;
const BORDER_RING_PX = 2;

/**
 * Inspects an RGBA8888 pixel buffer to verify transparent background quality
 * and extract tight foreground geometry for jitter-free multi-state alignment.
 */
export function analyzeRgbaAlpha(rgba: Uint8Array, width: number, height: number): AlphaAnalysis {
  if (width <= 0 || height <= 0 || rgba.length < width * height * 4) {
    throw new Error('Invalid RGBA buffer dimensions for avatar alpha analysis.');
  }

  let borderTotal = 0;
  let borderOpaque = 0;
  let foregroundCount = 0;
  let weightedX = 0;
  let totalAlpha = 0;
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;

  for (let y = 0; y < height; y += 1) {
    const isBorderY = y < BORDER_RING_PX || y >= height - BORDER_RING_PX;
    for (let x = 0; x < width; x += 1) {
      const alpha = rgba[(y * width + x) * 4 + 3] ?? 0;
      const isBorder = isBorderY || x < BORDER_RING_PX || x >= width - BORDER_RING_PX;
      if (isBorder) {
        borderTotal += 1;
        if (alpha > ALPHA_BORDER_THRESHOLD) {
          borderOpaque += 1;
        }
      }
      if (alpha >= ALPHA_FOREGROUND_THRESHOLD) {
        foregroundCount += 1;
        weightedX += (x + 0.5) * alpha;
        totalAlpha += alpha;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  const totalPixels = width * height;
  const borderOpaqueRatio = borderTotal > 0 ? borderOpaque / borderTotal : 1;
  const coverageRatio = foregroundCount / totalPixels;
  const hasTransparency = borderOpaqueRatio <= MAX_TRANSPARENT_BORDER_RATIO;
  const isEmpty = foregroundCount === 0 || coverageRatio < MIN_FOREGROUND_COVERAGE;

  if (isEmpty) {
    return {
      width,
      height,
      borderOpaqueRatio,
      coverageRatio,
      hasTransparency,
      isEmpty: true,
      bounds: { minX: 0, minY: 0, maxX: width - 1, maxY: height - 1, width, height },
      centroidX: width / 2,
      bottomY: height,
    };
  }

  const boundsWidth = maxX - minX + 1;
  const boundsHeight = maxY - minY + 1;
  return {
    width,
    height,
    borderOpaqueRatio,
    coverageRatio,
    hasTransparency,
    isEmpty: false,
    bounds: {
      minX,
      minY,
      maxX,
      maxY,
      width: boundsWidth,
      height: boundsHeight,
    },
    centroidX: totalAlpha > 0 ? weightedX / totalAlpha : minX + boundsWidth / 2,
    bottomY: maxY + 1,
  };
}

/**
 * Computes source crop and destination draw rects to normalize a character cell
 * into a square `targetSize x targetSize` tile with safe padding, anchoring the
 * foreground's horizontal centroid and bottom baseline so state swaps never jump.
 */
export function computeNormalizedCellPlacement(
  analysis: AlphaAnalysis,
  sourceWidth: number,
  sourceHeight: number,
  targetSize: number,
  options: {
    /** Padding fraction on each side (default 0.03 → 94% usable interior). */
    paddingRatio?: number;
    /** Target bottom baseline fraction in `[0, 1]` (default 0.96). */
    baselineRatio?: number;
    /** Optional reference foreground height ratio from cell 0 for consistent scale across cells. */
    referenceHeightRatio?: number;
  } = {},
): { src: DrawRect; dst: DrawRect; appliedScale: number } {
  const paddingRatio = options.paddingRatio ?? 0.03;
  const baselineRatio = options.baselineRatio ?? 0.96;
  const usableSize = targetSize * (1 - paddingRatio * 2);

  // When background is opaque (no clean cutout), center-crop the full square without shifting.
  if (!analysis.hasTransparency || analysis.isEmpty) {
    const side = Math.min(sourceWidth, sourceHeight);
    return {
      src: {
        x: (sourceWidth - side) / 2,
        y: (sourceHeight - side) / 2,
        width: side,
        height: side,
      },
      dst: { x: 0, y: 0, width: targetSize, height: targetSize },
      appliedScale: targetSize / side,
    };
  }

  const scaleX = sourceWidth / analysis.width;
  const scaleY = sourceHeight / analysis.height;
  const srcMinX = analysis.bounds.minX * scaleX;
  const srcMinY = analysis.bounds.minY * scaleY;
  const srcBoundsW = Math.max(1, analysis.bounds.width * scaleX);
  const srcBoundsH = Math.max(1, analysis.bounds.height * scaleY);
  const srcCentroidX = analysis.centroidX * scaleX;
  const srcBottomY = analysis.bottomY * scaleY;

  const fitScale = Math.min(usableSize / srcBoundsW, usableSize / srcBoundsH);
  let targetScale = fitScale;
  if (options.referenceHeightRatio && options.referenceHeightRatio > 0) {
    const refHeightScale = (usableSize * options.referenceHeightRatio) / srcBoundsH;
    // Stay within fit bounds so tall gestures (raised ears/hands) never clip outside the tile.
    targetScale = Math.min(fitScale, Math.max(fitScale * 0.82, refHeightScale));
  }

  const drawW = srcBoundsW * targetScale;
  const drawH = srcBoundsH * targetScale;
  const centroidOffsetInBounds = (srcCentroidX - srcMinX) * targetScale;
  const desiredX = targetSize * 0.5 - centroidOffsetInBounds;
  const minAllowedX = targetSize * paddingRatio;
  const maxAllowedX = targetSize - targetSize * paddingRatio - drawW;
  const clampedX = Math.max(minAllowedX, Math.min(maxAllowedX, desiredX));

  const bottomOffsetInBounds = (srcBottomY - srcMinY) * targetScale;
  const desiredY = targetSize * baselineRatio - bottomOffsetInBounds;
  const minAllowedY = targetSize * paddingRatio;
  const maxAllowedY = targetSize - targetSize * paddingRatio - drawH;
  const clampedY = Math.max(minAllowedY, Math.min(maxAllowedY, desiredY));

  return {
    src: { x: srcMinX, y: srcMinY, width: srcBoundsW, height: srcBoundsH },
    dst: { x: clampedX, y: clampedY, width: drawW, height: drawH },
    appliedScale: targetScale,
  };
}
