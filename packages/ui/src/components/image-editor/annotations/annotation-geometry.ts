import {
  clampNumber,
  framePointToCanvasPoint,
  resolveLengthInCanvas,
  type PixelPoint,
} from './annotation-coordinates';
import {
  MAX_FREEHAND_POINTS,
  type ImageAnnotationItem,
  type NormalizedPoint,
  type NormalizedRect,
  type TextAnnotation,
} from './annotation-types';

const DEFAULT_MIN_POINT_DISTANCE = 0.0025;
const MIN_DRAG_NORM_DISTANCE = 0.005;
const ARROW_HEAD_HALF_ANGLE_RAD = Math.PI / 6;

export type ArrowGeometry = {
  readonly shaftStart: PixelPoint;
  readonly shaftEnd: PixelPoint;
  readonly tip: PixelPoint;
  readonly wingLeft: PixelPoint;
  readonly wingRight: PixelPoint;
  readonly headSvgPath: string;
};

export type TextBadgeGeometry = {
  readonly pillX: number;
  readonly pillY: number;
  readonly pillWidth: number;
  readonly pillHeight: number;
  readonly radius: number;
  readonly paddingX: number;
  readonly paddingY: number;
  readonly textX: number;
  readonly textY: number;
  readonly borderWidth: number;
};

function formatCoord(value: number): string {
  return Number.isFinite(value) ? (Math.round(value * 100) / 100).toString() : '0';
}

/**
 * Appends a pointer sample while deduplicating dense points on high-refresh displays and
 * respecting `MAX_FREEHAND_POINTS`.
 */
export function appendFreehandPoint(
  points: readonly NormalizedPoint[],
  next: NormalizedPoint,
  minDistance = DEFAULT_MIN_POINT_DISTANCE,
  maxPoints = MAX_FREEHAND_POINTS,
): readonly NormalizedPoint[] {
  if (points.length === 0) return [next];
  const last = points[points.length - 1];
  if (Math.hypot(next.x - last.x, next.y - last.y) < minDistance) {
    return points;
  }
  if (points.length >= maxPoints) {
    // Replace the trailing point so the live stroke still reaches the user's current finger.
    return [...points.slice(0, maxPoints - 1), next];
  }
  return [...points, next];
}

function perpendicularDistance(
  point: NormalizedPoint,
  lineStart: NormalizedPoint,
  lineEnd: NormalizedPoint,
): number {
  const dx = lineEnd.x - lineStart.x;
  const dy = lineEnd.y - lineStart.y;
  const lengthSq = dx * dx + dy * dy;
  if (lengthSq <= 1e-12) {
    return Math.hypot(point.x - lineStart.x, point.y - lineStart.y);
  }
  return (
    Math.abs(dy * point.x - dx * point.y + lineEnd.x * lineStart.y - lineEnd.y * lineStart.x) /
    Math.sqrt(lengthSq)
  );
}

function rdpSimplify(points: readonly NormalizedPoint[], epsilon: number): NormalizedPoint[] {
  if (points.length <= 2) return [...points];
  const first = points[0];
  const last = points[points.length - 1];
  let maxDistance = 0;
  let splitIndex = 0;
  for (let index = 1; index < points.length - 1; index += 1) {
    const distance = perpendicularDistance(points[index], first, last);
    if (distance > maxDistance) {
      maxDistance = distance;
      splitIndex = index;
    }
  }
  if (maxDistance > epsilon) {
    const left = rdpSimplify(points.slice(0, splitIndex + 1), epsilon);
    const right = rdpSimplify(points.slice(splitIndex), epsilon);
    return [...left.slice(0, -1), ...right];
  }
  return [first, last];
}

/** Simplifies a completed freehand/mosaic stroke while preserving endpoints and bounded point count. */
export function simplifyPolyline(
  points: readonly NormalizedPoint[],
  epsilon = 0.0015,
  maxPoints = MAX_FREEHAND_POINTS,
): readonly NormalizedPoint[] {
  if (points.length <= 2) return points;
  let currentEpsilon = Math.max(0, epsilon);
  let simplified = rdpSimplify(points, currentEpsilon);
  while (simplified.length > maxPoints && currentEpsilon < 0.1) {
    currentEpsilon = currentEpsilon === 0 ? 0.002 : currentEpsilon * 1.5;
    simplified = rdpSimplify(points, currentEpsilon);
  }
  if (simplified.length > maxPoints) {
    const stride = (simplified.length - 1) / (maxPoints - 1);
    const decimated: NormalizedPoint[] = [];
    for (let index = 0; index < maxPoints - 1; index += 1) {
      decimated.push(simplified[Math.round(index * stride)]);
    }
    decimated.push(simplified[simplified.length - 1]);
    return decimated;
  }
  return simplified;
}

/**
 * Builds a smooth quadratic midpoint SVG path from pixel points. Shared between declarative Skia
 * preview and imperative CPU Skia export.
 */
export function buildSmoothPolylineSvgPath(points: readonly PixelPoint[]): string {
  if (points.length === 0) return '';
  const first = points[0];
  if (points.length === 1) {
    return `M ${formatCoord(first.x)} ${formatCoord(first.y)} L ${formatCoord(first.x + 0.01)} ${formatCoord(first.y)}`;
  }
  if (points.length === 2) {
    const second = points[1];
    return `M ${formatCoord(first.x)} ${formatCoord(first.y)} L ${formatCoord(second.x)} ${formatCoord(second.y)}`;
  }
  const commands: string[] = [`M ${formatCoord(first.x)} ${formatCoord(first.y)}`];
  for (let index = 1; index < points.length - 1; index += 1) {
    const current = points[index];
    const next = points[index + 1];
    const midX = (current.x + next.x) / 2;
    const midY = (current.y + next.y) / 2;
    commands.push(
      `Q ${formatCoord(current.x)} ${formatCoord(current.y)} ${formatCoord(midX)} ${formatCoord(midY)}`,
    );
  }
  const last = points[points.length - 1];
  commands.push(`L ${formatCoord(last.x)} ${formatCoord(last.y)}`);
  return commands.join(' ');
}

/** Computes crisp arrow shaft endpoints and filled 30-degree triangular arrowhead vertices. */
export function computeArrowGeometry(
  start: PixelPoint,
  end: PixelPoint,
  strokeWidthPx: number,
): ArrowGeometry | null {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const length = Math.hypot(dx, dy);
  if (!Number.isFinite(length) || length < 1) return null;

  const angle = Math.atan2(dy, dx);
  const headLength = clampNumber(
    strokeWidthPx * 4.2,
    Math.min(length * 0.45, Math.max(8, strokeWidthPx * 2.5)),
    Math.min(length * 0.55, Math.max(12, strokeWidthPx * 5.5)),
  );
  // Shorten the stroked shaft slightly inside the filled triangle so round line caps never poke past the tip.
  const shaftRetract = Math.min(length * 0.5, headLength * 0.72);
  const ux = dx / length;
  const uy = dy / length;
  const shaftEnd: PixelPoint = {
    x: end.x - ux * shaftRetract,
    y: end.y - uy * shaftRetract,
  };
  const wingLeft: PixelPoint = {
    x: end.x - headLength * Math.cos(angle - ARROW_HEAD_HALF_ANGLE_RAD),
    y: end.y - headLength * Math.sin(angle - ARROW_HEAD_HALF_ANGLE_RAD),
  };
  const wingRight: PixelPoint = {
    x: end.x - headLength * Math.cos(angle + ARROW_HEAD_HALF_ANGLE_RAD),
    y: end.y - headLength * Math.sin(angle + ARROW_HEAD_HALF_ANGLE_RAD),
  };
  const headSvgPath =
    `M ${formatCoord(end.x)} ${formatCoord(end.y)} ` +
    `L ${formatCoord(wingLeft.x)} ${formatCoord(wingLeft.y)} ` +
    `L ${formatCoord(wingRight.x)} ${formatCoord(wingRight.y)} Z`;

  return {
    shaftStart: start,
    shaftEnd,
    tip: end,
    wingLeft,
    wingRight,
    headSvgPath,
  };
}

/**
 * Computes downsampled pixel-grid dimensions for destructive mosaic pixelation.
 * Guarantees each coarse cell spans at least 6px (when image allows) and never exceeds output bounds.
 */
export function computeMosaicGridSize(
  outputWidth: number,
  outputHeight: number,
  blockSizePx: number,
): { readonly width: number; readonly height: number } {
  const safeOutW = Math.max(1, Math.round(outputWidth));
  const safeOutH = Math.max(1, Math.round(outputHeight));
  const safeBlock = Math.max(6, blockSizePx);
  return {
    width: clampNumber(Math.round(safeOutW / safeBlock), 1, safeOutW),
    height: clampNumber(Math.round(safeOutH / safeBlock), 1, safeOutH),
  };
}

/**
 * Estimates rendered text width in pixels, weighting wide CJK/fullwidth/emoji glyphs (~1.0em)
 * separately from narrow Latin glyphs (~0.6em) so preview pill centering and hit-testing track
 * Skia Paragraph layout across scripts.
 */
export function estimateAnnotationTextWidth(
  text: string,
  fontSizePx: number,
  maxWidth: number,
): number {
  let units = 0;
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    if (code >= 0x2e80 || code > 0xffff) {
      units += 1;
    } else if (char === ' ') {
      units += 0.34;
    } else {
      units += 0.6;
    }
  }
  return Math.min(maxWidth, Math.max(fontSizePx * 1.6, units * fontSizePx));
}

/** Computes a high-contrast text label pill centered on `anchor` and clamped inside canvas bounds. */
export function computeTextBadgeGeometry(
  anchor: PixelPoint,
  textWidth: number,
  textHeight: number,
  fontSizePx: number,
  boundsWidth: number,
  boundsHeight: number,
): TextBadgeGeometry {
  const paddingX = Math.max(6, fontSizePx * 0.55);
  const paddingY = Math.max(3, fontSizePx * 0.28);
  const radius = Math.max(4, fontSizePx * 0.4);
  const borderWidth = Math.max(1, fontSizePx * 0.06);
  const margin = Math.max(4, fontSizePx * 0.2);
  const pillWidth = Math.min(Math.max(1, boundsWidth - margin * 2), textWidth + paddingX * 2);
  const pillHeight = Math.min(Math.max(1, boundsHeight - margin * 2), textHeight + paddingY * 2);
  const maxX = Math.max(margin, boundsWidth - pillWidth - margin);
  const maxY = Math.max(margin, boundsHeight - pillHeight - margin);
  const pillX = clampNumber(anchor.x - pillWidth / 2, margin, maxX);
  const pillY = clampNumber(anchor.y - pillHeight / 2, margin, maxY);

  return {
    pillX,
    pillY,
    pillWidth,
    pillHeight,
    radius,
    paddingX,
    paddingY,
    textX: pillX + (pillWidth - textWidth) / 2,
    textY: pillY + (pillHeight - textHeight) / 2,
    borderWidth,
  };
}

/** Filters accidental zero-length drags while allowing intentional single-tap brush dots. */
export function isMeaningfulAnnotation(item: ImageAnnotationItem): boolean {
  switch (item.kind) {
    case 'freehand':
      return item.points.length >= 1;
    case 'arrow':
      return (
        Math.hypot(item.end.x - item.start.x, item.end.y - item.start.y) >= MIN_DRAG_NORM_DISTANCE
      );
    case 'rect':
      return (
        item.rect.width >= MIN_DRAG_NORM_DISTANCE || item.rect.height >= MIN_DRAG_NORM_DISTANCE
      );
    case 'mosaic':
      return item.shape === 'brush'
        ? item.points.length >= 1
        : item.rect.width >= MIN_DRAG_NORM_DISTANCE || item.rect.height >= MIN_DRAG_NORM_DISTANCE;
    case 'text':
      return item.text.trim().length > 0;
  }
}

/** Hit-tests existing text labels from topmost to bottommost for tap-to-edit or drag-to-move. */
export function hitTestTextAnnotation(
  annotations: readonly ImageAnnotationItem[],
  framePoint: NormalizedPoint,
  crop: NormalizedRect,
  canvasWidth: number,
  canvasHeight: number,
  frameWidth: number,
  frameHeight: number,
): TextAnnotation | null {
  const tapPx = framePointToCanvasPoint(framePoint, crop, canvasWidth, canvasHeight);
  for (let index = annotations.length - 1; index >= 0; index -= 1) {
    const item = annotations[index];
    if (item.kind !== 'text') continue;
    const anchorPx = framePointToCanvasPoint(item.position, crop, canvasWidth, canvasHeight);
    const fontSizePx = resolveLengthInCanvas(
      item.fontSize,
      frameWidth,
      frameHeight,
      crop,
      canvasWidth,
      canvasHeight,
      12,
    );
    const estimatedTextWidth = estimateAnnotationTextWidth(
      item.text,
      fontSizePx,
      canvasWidth * 0.82,
    );
    const estimatedTextHeight = fontSizePx * 1.3;
    const badge = computeTextBadgeGeometry(
      anchorPx,
      estimatedTextWidth,
      estimatedTextHeight,
      fontSizePx,
      canvasWidth,
      canvasHeight,
    );
    const slop = 10;
    if (
      tapPx.x >= badge.pillX - slop &&
      tapPx.x <= badge.pillX + badge.pillWidth + slop &&
      tapPx.y >= badge.pillY - slop &&
      tapPx.y <= badge.pillY + badge.pillHeight + slop
    ) {
      return item;
    }
  }
  return null;
}
